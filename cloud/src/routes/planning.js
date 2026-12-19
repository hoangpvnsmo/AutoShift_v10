import { attendance } from "../repositories/attendance.js";
import { editBoard } from "../repositories/board-edit.js";
import { findActiveUser, displayNames } from "../auth/users.js";
import { CatalogError, check } from "../services/catalog.js";
import { submit, cancel, claim, finish, failJob } from "../repositories/solver.js";
import { applyYear, monthAction } from "../repositories/plans.js";
import { monthView } from "../repositories/month-view.js";
import { publication } from "../repositories/publication.js";
import { snapshotRoute } from "../repositories/snapshots.js";

export async function planningRoute(request, env, identity, writeUser, json, onOfficialSwap) {
  const url = new URL(request.url);
  const path = url.pathname;
  const time = path.match(/^\/api\/attendance\/(\d{4}-(?:0[1-9]|1[0-2]))$/);
  const start = path === "/api/jobs";
  const job = path.match(/^\/api\/jobs\/(\d+)\/(apply|cancel)$/);
  const month = path.match(/^\/api\/months\/(\d{4}-(?:0[1-9]|1[0-2]))(\/action)?$/);
  const next = path === "/api/solver/claim";
  const solver = path.match(/^\/api\/solver\/(\d+)\/(heartbeat|finish)$/);
  const file = path.match(/^\/api\/operations\/(\d{4}-(?:0[1-9]|1[0-2]))\/files\/(-?[1-9]\d*)$/);
  const edit = path.match(
    /^\/api\/operations\/(\d{4}-(?:0[1-9]|1[0-2]))\/(import|(?:official|proposed)\/edit)$/,
  );
  const publish = path.match(/^\/api\/operations\/(\d{4}-(?:0[1-9]|1[0-2]))\/(publish|recall)$/);
  const snapshot = path.match(/^\/api\/years\/(\d{4})\/snapshot(\/verify)?$/);
  if (!time && !start && !job && !month && !next && !solver && !publish && !edit && !file && !snapshot) return null;
  const db = env.DB;
  try {
    const read = (time && request.method === "GET") || file || (month && !month[2]) || (snapshot && !snapshot[2] && request.method === "GET");
    check(request.method === (read ? "GET" : "POST"), "Phương thức không được hỗ trợ.", 405);
    const user = read ? await findActiveUser(db, identity.email) : writeUser;
    if (edit) {
      const [channel] = edit[2].split("/");
      const upload = channel === "import";
      check(
        user && (user.role === "admin" || (!upload && user.role === "employee")),
        "Không có quyền sửa lịch.",
        403,
      );
      const body = await request.json();
      check(
        body &&
          typeof body === "object" &&
          !Array.isArray(body) &&
          upload === Object.hasOwn(body, "schedule") &&
          (body.preview === undefined || typeof body.preview === "boolean") &&
          (body.accept === undefined || typeof body.accept === "boolean"),
      );
      return json(
        await editBoard(
          db,
          user,
          edit[1],
          upload ? "proposed" : channel,
          body,
          onOfficialSwap,
        ),
      );
    }
    check(user?.role === "admin", "Chỉ quản trị viên được thực hiện thao tác này.", 403);
    if (time) return json(await attendance(db,user,time[1],read ? null : await request.json(),url.searchParams.get("job")));
    if (file) {
      const id = Number(file[2]);
      check(Number.isSafeInteger(id));
      const table = id > 0 ? "operation_events" : "month_records";
      const original = await db
        .prepare(
          `SELECT filename,file_data FROM ${table}
        WHERE month=? AND id=? AND file_data IS NOT NULL`,
        )
        .bind(file[1], Math.abs(id))
        .first();
      check(original, "Không tìm thấy Excel gốc.", 404);
      return new Response(new Uint8Array(original.file_data), {
        headers: {
          "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": "attachment; filename*=UTF-8''" + encodeURIComponent(original.filename),
          "Cache-Control": "private, no-store",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }
    if (snapshot)
      return await snapshotRoute(request, db, Number(snapshot[1]), user, json, Boolean(snapshot[2]));
    if (read) {
      const view = await monthView(db, month[1], url.searchParams);
      await displayNames(db, view.registrations ?? [], "updated_by");
      return json(view);
    }
    if (next || solver)
      check(
        env.SOLVER_EMAIL && identity.email === env.SOLVER_EMAIL.trim().toLowerCase(),
        "Danh tính không có quyền nhận kết quả Solver.",
        403,
      );
    if (next) return json(await claim(db));
    if (job || solver) {
      const [, raw, action] = job ?? solver;
      const id = Number(raw);
      check(Number.isSafeInteger(id) && id > 0);
      if (action === "cancel") return json(await cancel(db, user, id));
      if (action === "apply") return json(await applyYear(db, user, id));
      if (action === "heartbeat")
        return json({
          running: Boolean(
            await db.prepare("SELECT 1 FROM jobs WHERE id=? AND status='running'").bind(id).first(),
          ),
        });
      try {
        return json(await finish(db, id, await request.json()));
      } catch (error) {
        await failJob(
          db,
          id,
          error.status === 409 || error.message.includes("stale_personnel_edit") ? "stale" : "invalid",
        );
        throw error;
      }
    }
    const body = await request.json();
    if (publish) return json(await publication(db, user, publish[1], publish[2], body));
    if (start) return json(await submit(db, user, body), 202);
    return json(await monthAction(db, user, month[1], body));
  } catch (error) {
    if (error instanceof CatalogError) return json({ detail: error.message }, error.status);
    if (error instanceof SyntaxError) return json({ detail: "Dữ liệu JSON không hợp lệ." }, 400);
    if (error.message.includes("stale_personnel_edit"))
      return json(
        {
          detail: start
            ? "Đang có tác vụ khác, tháng đã công bố hoặc nguồn đã đổi."
            : "Dữ liệu đã thay đổi hoặc phương án xung đột với lịch đã công bố.",
        },
        409,
      );
    throw error;
  }
}
