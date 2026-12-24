import { shiftSettings } from "../repositories/shifts.js";
import { sheetsStatus } from "../services/sheets.js";
import { manageMail } from "../services/mail.js";
import { workEvents } from "../repositories/work-events.js";
import { findActiveUser, displayNames } from "../auth/users.js";
import { isValidYear, vietnamToday } from "../services/years.js";
import {
  CatalogError,
  check,
  calendarData,
  policyData,
  defaults,
  readConfigs,
  workflowConfig,
} from "../services/catalog.js";
import { annualTotals, workPeriods } from "../services/statistics.js";
import { buildReport } from "../services/reports.js";
import { operationIndex, readBoard } from "../repositories/boards.js";
import { saveWindows, registerDays } from "../repositories/registrations.js";
import { readYearData, yearSummary, audit, guardedWrite } from "../repositories/year-data.js";
import { listTasks, saveTask } from "../repositories/tasks.js";

const conflict = "Dữ liệu đã thay đổi. Vui lòng tải lại trang.";
const statement =
  "INSERT INTO settings(workflow,payload_json) VALUES(?,?) ON CONFLICT(workflow) DO UPDATE SET payload_json=excluded.payload_json";

async function settings(db, user, key, body, editor) {
  if (key === "operations/policy") {
    const row = await db.prepare("SELECT value FROM web_meta WHERE key='operating_policy'").first();
    const saved = row ? JSON.parse(row.value) : null;
    const policy = {
      revision: saved?.revision ?? 0,
      official: { ...defaults, ...saved?.official },
      proposed: { ...defaults, ...saved?.proposed },
    };
    if (body === undefined)
      return editor
        ? {
            policy,
            defaults,
            labels: {
              leader: "Điều độ viên phụ trách",
              overlap: "Gối ca",
              staffing: "Đủ người mỗi ca",
              rest_3_1: "Không trực ca 3 sang ca 1 hôm sau",
            },
          }
        : policy;
    const next = policyData(body);
    check(policy.revision === body.revision, conflict, 409);
    await guardedWrite(
      db,
      "(SELECT value FROM web_meta WHERE key='operating_policy') IS ?",
      [row?.value ?? null],
      [
        db
          .prepare(
            "INSERT INTO web_meta VALUES('operating_policy',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
          )
          .bind(JSON.stringify(next)),
        audit(db, user, "Cập nhật quy tắc vận hành", JSON.stringify(next)),
      ],
    );
    return next;
  }
  if (!key)
    return readConfigs(
      (await db.prepare("SELECT * FROM settings WHERE workflow NOT LIKE 'calendar:%'").all()).results,
    );
  const value = workflowConfig(key, body);
  await db.batch([
    db.prepare(statement).bind(key, JSON.stringify(value)),
    audit(db, user, "Lưu cấu hình", key),
  ]);
  return { ok: true };
}

async function yearRoute(db, user, year, part, body, url) {
  check(isValidYear(year), "Năm không hợp lệ.");
  if (part === "shifts") return shiftSettings(db,user,year,body);
  if (part === "personnel-order") {
    const { order, expected } = body ?? {};
    check(
      Array.isArray(order) && order.length && Array.isArray(expected) && expected.length === order.length,
      "Danh sách sắp xếp không hợp lệ.",
    );
    const remaining = new Set(expected);
    check(
      order.every((id) => Number.isSafeInteger(id) && id > 0 && remaining.delete(id)),
      "ID nhân sự bị trùng hoặc không thuộc danh sách.",
    );
    await guardedWrite(
      db,
      `(SELECT json_group_array(employee_id) FROM
      (SELECT employee_id FROM employee_profiles WHERE year=? ORDER BY display_order,employee_id))=?`,
      [year, JSON.stringify(expected)],
      [
        db
          .prepare(
            `UPDATE employee_profiles SET display_order=j.key+1
          FROM json_each(?) j WHERE year=? AND employee_id=j.value`,
          )
          .bind(JSON.stringify(order), year),
        audit(db, user, "Sắp xếp nhân sự", String(year)),
      ],
    );
    return { ok: true };
  }
  if (!part) {
    const summary = await yearSummary(db, year);
    check(summary, "Không tìm thấy năm.", 404);
    await displayNames(db, summary.revisions, "created_by");
    return summary;
  }
  if (part === "tasks")
    return body === undefined ? listTasks(db, year, user) : saveTask(db, user, year, body);
  const schedule = ["statistics", "overtime-statistics", "reports"].includes(part);
  const view = part === "statistics" ? (url.searchParams.get("view") ?? "latest") : "latest";
  const jobId =
    part === "statistics" && url.searchParams.has("job_id")
      ? Number(url.searchParams.get("job_id"))
      : null;
  check(
    ["latest", "year"].includes(view) &&
      (jobId === null || (Number.isSafeInteger(jobId) && jobId > 0)),
    "Chọn loại thống kê hợp lệ.",
  );
  const live = part === "overtime-statistics";
  const data = await readYearData(db, year, {
    schedule,
    report: part === "reports",
    live,
    annual: view === "year",
    jobId,
  });
  check(data, "Không tìm thấy năm.", 404);
  const { row, ctx, core } = data;
  if (schedule) {
    const today = vietnamToday();
    if (part === "reports")
      return buildReport(
        data,
        workPeriods(data, today, url.searchParams.get("month")),
        url.searchParams,
      );
    const totals = annualTotals(data, today, undefined, live);
    return part === "statistics"
      ? totals
      : totals.map(({ employee_id, name, shift_ot_minutes, monthly_shift_ot }) => ({
          employee_id,
          name,
          shift_ot_minutes,
          monthly_shift_ot,
        }));
  }
  if (part === "calendar") {
    if (body === undefined)
      return {
        generation: row.generation,
        holidays: Object.entries(ctx.holidays)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([day, name]) => ({ day, name })),
        core_days: core,
        rules: ctx.months[year + "-01"].rules,
      };
    check(body?.generation === row.generation, conflict, 409);
    const next = calendarData(ctx, body);
    // V8 validates the composed plan before accepting new rules. Never bypass validation.
    check(
      row.current_revision_id === null && row.base_revision_id === null,
      "Năm đã có kế hoạch. Cần kiểm tra lịch bằng bộ kiểm tra V8 trước khi lưu.",
      409,
    );
    await guardedWrite(
      db,
      "EXISTS(SELECT 1 FROM years WHERE year=? AND generation=? AND current_revision_id IS NULL AND base_revision_id IS NULL)",
      [year, row.generation],
      [
        db
          .prepare("UPDATE years SET context_json=?,generation=generation+1 WHERE year=?")
          .bind(JSON.stringify(next.ctx), year),
        db.prepare(statement).bind("calendar:" + year, JSON.stringify(next.core)),
        audit(db, user, "Cập nhật lễ và quy tắc", String(year)),
      ],
    );
    return { ok: true, generation: row.generation + 1 };
  }
}

export async function catalogRoute(request, db, email, writeUser, json, env = { DB: db }) {
  const url = new URL(request.url);
  const path = url.pathname;
  const year = path.match(
    /^\/api\/years\/(\d{4})(?:\/(calendar|shifts|personnel-order|tasks|statistics|overtime-statistics|reports))?$/,
  );
  const board = path.match(/^\/api\/operations\/(\d{4}-(?:0[1-9]|1[0-2]))\/(official|proposed)$/);
  const index = path === "/api/operations/index";
  const windows = path === "/api/operations/windows";
  const registration = path.match(/^\/api\/months\/(\d{4}-(?:0[1-9]|1[0-2]))\/registrations$/);
  const job = path.match(/^\/api\/jobs\/(\d+)(\/audit)?$/);
  const task = path.match(/^\/api\/tasks\/(\d+)\/status$/);
  const config = path.match(/^\/api\/config(?:\/([a-z_]+))?$/);
  const policy = path === "/api/operations/policy";
  const tracking = path === "/api/work-events";
  const events = path === "/api/events";
  const mail = path.match(/^\/api\/mail(?:\/(history|test)|\/([1-9]\d*)\/retry)?$/);
  if (
    !year &&
    !job &&
    !task &&
    !config &&
    !policy &&
    !tracking &&
    !events &&
    !board &&
    !index &&
    !windows &&
    !registration &&
    !mail
  )
    return null;
  try {
    const method = request.method;
    const read = method === "GET";
    const part = year?.[2];
    const editable = policy || part === "shifts" || part === "calendar" || part === "personnel-order";
    const allowed = mail
      ? mail[1] === "history" ? read : mail[1] || mail[2] ? method === "POST" : read || method === "PUT"
      : read
      ? part !== "personnel-order" && !task && !config?.[1] && !windows && !registration
      : method === "PUT"
        ? editable || config?.[1] || windows
        : method === "POST" && (tracking || task || part === "tasks" || registration);
    check(allowed, "Phương thức không được hỗ trợ.", 405);
    const user = read ? await findActiveUser(db, email) : writeUser;
    check(
      user &&
        (user.role === "admin" ||
          board ||
          index ||
          (user.role === "employee" &&
            ((tracking && read) ||
              registration ||
              ["tasks", "overtime-statistics", "reports"].includes(part)))),
      "Bạn không có quyền thực hiện thao tác này.",
      403,
    );
    let body;
    if (!read && !(mail && method === "POST")) {
      try {
        body = await request.json();
      } catch {
        throw new CatalogError("Dữ liệu JSON không hợp lệ.");
      }
    }
    if (mail && mail[1] !== "history")
      return json(await manageMail(env, user, mail[1] || mail[2], body, url.origin));
    if (tracking) return json(await workEvents(db, user, read ? undefined : body));
    if (mail) {
      const history = await db
        .prepare(
          `SELECT m.event_id,m.status,m.attempts,m.sent_at,m.recipients,
        m.remaining,m.last_error,e.actor,e.action,e.month,e.stamp
        FROM mail_outbox m JOIN operation_events e ON e.id=m.event_id
        ORDER BY m.status='failed' DESC,m.event_id DESC LIMIT 200`,
        )
        .all();
      return json(
        (await displayNames(db, history.results)).map((r) => ({
          ...r,
          recipients: JSON.parse(r.recipients),
          remaining: JSON.parse(r.remaining),
        })),
      );
    }
    if (events) {
      const { results } = await db.prepare(
        "SELECT id,created_at,actor,action,month,detail FROM events ORDER BY id DESC LIMIT 200",
      ).all();
      return json(await displayNames(db, results));
    }
    if (job) {
      const id = Number(job[1]);
      check(Number.isSafeInteger(id) && id > 0);
      if (job[2]) {
        const audit = await db.prepare("SELECT audit_json FROM job_audits WHERE job_id=?").bind(id).first();
        check(audit, "Không có dữ liệu đối soát cho lần chạy này.", 404);
        return new Response(audit.audit_json, {
          headers: {
            "Content-Type": "application/json",
            "Cache-Control": "no-store",
            "Content-Disposition": "attachment; filename=AutoShift-audit-" + id + ".json",
          },
        });
      }
      const result = await db
        .prepare(
          `SELECT id,workflow,year,month,status,actor,created_at,finished_at,result_id,applied,report_json,log FROM jobs WHERE id=?`,
        )
        .bind(id)
        .first();
      check(result, "Không tìm thấy lần chạy.", 404);
      await displayNames(db, [result]);
      const { report_json, ...details } = result;
      return json({
        ...details,
        applied: Boolean(result.applied),
        report: JSON.parse(report_json),
      });
    }
    if (task) {
      check(Number.isSafeInteger(Number(task[1])) && Number(task[1]) > 0);
      return json(await saveTask(db, user, null, body, Number(task[1])));
    }
    if (index) return json(await operationIndex(db));
    if (windows) return json(await saveWindows(db, user, body));
    if (registration) return json(await registerDays(db, user, registration[1], body));
    if (board) {
      const screen = url.searchParams.get("view") ?? "";
      check(!screen || (board[2] === "proposed" && ["registration","optimized","first","second","final"].includes(screen)));
      const employeeProposal = user.role === "employee" && board[2] === "proposed";
      if (employeeProposal)
        check(["registration", "second", "final"].includes(screen), "Không có quyền xem mốc lịch này.", 403);
      const archiveId = url.searchParams.has("stage_id") ? Number(url.searchParams.get("stage_id")) : null;
      const archiveStage = screen === "first" ? "PUBLISH_1" :
        board[2] === "official" || ["second","final"].includes(screen) ? "PUBLISH_2" : null;
      if (archiveId !== null) {
        check(user.role === "admin", "Chỉ quản lý được xem bản thu hồi.",403);
        check(archiveStage && Number.isSafeInteger(archiveId) && archiveId > 0);
      }
      const result = await readBoard(db, board[1], board[2], board[2], true,
        archiveId && !screen ? "actual" : screen, archiveId);
      if (screen === "registration" && user.role !== "admin")
        check(result.visible, "Lịch tháng này chưa được mở xem.", 403);
      if (archiveStage && user.role === "admin")
        result.archives = (await db.prepare(`SELECT id,recalled_at FROM schedule_stages
          WHERE month=? AND stage=? AND recalled_at IS NOT NULL ORDER BY id DESC`)
          .bind(board[1],archiveStage).all()).results;
      if (user.role !== "admin" && board[2] === "proposed") {
        check(screen && !(screen === "first" && result.phase === "review"), "Bản lãnh đạo đang chỉnh sửa.",403);
        if (employeeProposal && screen === "second") delete result.before;
        if (result.checks) {
          delete result.checks.previous;
          delete result.checks.following;
        }
      }
      if (user.role !== "admin")
        for (const event of result.history) {
          delete event.exceptions;
          delete event.filename;
        }
      await displayNames(db, [
        ...result.history,
        ...result.history.flatMap(e => e.exceptions ?? []),
        ...Object.values(result.changed ?? {}),
      ]);
      await displayNames(db, result.registrations ?? [], "updated_by");
      return json(result);
    }
    if (policy || config)
      return json(
        await settings(
          db,
          user,
          policy ? "operations/policy" : config[1],
          body,
          url.searchParams.get("editor") === "true",
        ),
      );
    const result = await yearRoute(db, user, Number(year[1]), part, body, url);
    if (read && part === "calendar") result.sheets = await sheetsStatus(env, year[1]);
    return json(result);
  } catch (error) {
    if (error instanceof CatalogError) return json({ detail: error.message }, error.status);
    if (error.message.includes("stale_personnel_edit")) return json({ detail: conflict }, 409);
    throw error;
  }
}
