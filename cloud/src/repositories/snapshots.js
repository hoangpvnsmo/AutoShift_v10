import { check } from "../services/catalog.js";
import { isValidYear } from "../services/years.js";
import { assertSchedule } from "../services/planning.js";
import { audit, guardedWrite, monthVersion } from "./year-data.js";
import { mergeContext, splitContext, prepareDailyWrites } from "./context.js";

async function pack(raw) {
  const stream = new Blob([raw])
    .stream()
    .pipeThrough(new CompressionStream("gzip"));
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  check(bytes.length <= 1300000, "Tệp sau nén quá lớn cho một tác vụ D1.", 413);
  let text = "";
  for (let i = 0; i < bytes.length; i += 16384)
    text += String.fromCharCode(...bytes.subarray(i, i + 16384));
  return btoa(text);
}
async function unpack(text) {
  const bytes = Uint8Array.from(atob(text), (ch) => ch.charCodeAt(0));
  return new Response(
    new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip")),
  ).json();
}

async function current(db, year) {
  const [years, days, versions, profiles] = await db.batch([
    db
      .prepare(
        "SELECT generation,context_json,current_revision_id FROM years WHERE year=?",
      )
      .bind(year),
    db
      .prepare(
        "SELECT day,staff_json,demands_json FROM year_context_days WHERE year=? ORDER BY day",
      )
      .bind(year),
    db
      .prepare(
        `SELECT v.schedule_json FROM years y JOIN revision_months r ON r.revision_id=y.current_revision_id
      LEFT JOIN month_states s ON s.month=r.month JOIN month_versions v ON v.id=coalesce(s.published_id,r.version_id)
      WHERE y.year=? ORDER BY r.month`,
      )
      .bind(year),
    db
      .prepare("SELECT employee_id,name FROM employee_profiles WHERE year=?")
      .bind(year),
  ]);
  const row = years.results[0];
  check(
    row?.current_revision_id && versions.results.length === 12,
    "Năm chưa có đủ 12 tháng lịch nền.",
    409,
  );
  const context = mergeContext(row.context_json, days.results);
  for (const p of profiles.results)
    if (Object.hasOwn(context.employees, p.employee_id))
      context.employees[p.employee_id] = p.name;
  const schedule = Object.assign(
    {},
    ...versions.results.map((v) => JSON.parse(v.schedule_json)),
  );
  assertSchedule(context, schedule);
  return { context, schedule, generation: row.generation };
}

export async function snapshotRoute(request, db, year, user, json, verify) {
  check(isValidYear(year));
  if (request.method === "GET") {
    const { context, schedule, generation } = await current(db, year);
    const proof = await db
      .prepare(
        `SELECT report_json FROM jobs WHERE year=? AND workflow='snapshot'
      AND status='succeeded' AND source_generation=? ORDER BY id DESC LIMIT 1`,
      )
      .bind(year, generation)
      .first();
    const validation = proof && JSON.parse(proof.report_json).validation;
    check(
      validation?.valid,
      "Cần kiểm định bản lịch hiện tại trước khi xuất.",
      409,
    );
    return Response.json(
      { context, schedule, validation },
      {
        headers: {
          "Cache-Control": "no-store",
          "Content-Disposition":
            "attachment; filename=AutoShift-" + year + ".json",
        },
      },
    );
  }
  const existing = await db
    .prepare("SELECT current_revision_id,generation FROM years WHERE year=?")
    .bind(year)
    .first();
  let payload;
  if (verify) {
    check(existing?.current_revision_id, "Năm chưa có lịch nền.", 409);
    payload = { verify: true };
  } else {
    check(!existing, "Năm đã tồn tại. Không ghi đè dữ liệu.", 409);
    const raw = await request.arrayBuffer();
    check(
      raw.byteLength > 0 && raw.byteLength <= 32 * 1024 * 1024,
      "Tệp lịch trống hoặc vượt quá 32 MB.",
      413,
    );
    const input = JSON.parse(new TextDecoder().decode(raw));
    check(
      input?.context?.start === year + "-01-01" &&
        input.schedule &&
        input.validation?.valid === true,
      "Cần tệp JSON lịch năm đã kiểm định.",
    );
    payload = { packed: await pack(raw) };
  }
  const result = await guardedWrite(
    db,
    `NOT EXISTS(SELECT 1 FROM jobs WHERE workflow <> 'attendance' AND status IN ('queued','running'))
    AND (SELECT generation FROM years WHERE year=?) IS ?`,
    [year, existing?.generation ?? null],
    [
      db
        .prepare(
          `INSERT INTO jobs(workflow,year,status,actor,created_at,request_json,source_generation,log)
        VALUES('snapshot',?,'queued',?,?,?,?,?) RETURNING id`,
        )
        .bind(
          year,
          user.username,
          new Date().toISOString(),
          JSON.stringify(payload),
          existing?.generation ?? 0,
          "Đang chờ kiểm định lịch năm.",
        ),
      audit(
        db,
        user,
        verify ? "Yêu cầu kiểm định lịch năm" : "Yêu cầu nhập lịch năm",
        String(year),
      ),
    ],
  );
  return json({ id: result[1].results[0].id, queued: true }, 202);
}

export async function snapshotInput(db, job) {
  const request = JSON.parse(job.request_json);
  const data = request.verify
    ? await current(db, job.year)
    : await unpack(request.packed);
  check(
    !request.verify || job.source_generation === data.generation,
    "Nguồn năm đã thay đổi.",
    409,
  );
  return {
    id: job.id,
    workflow: "snapshot",
    year: job.year,
    verify: Boolean(request.verify),
    data,
  };
}

export async function finishSnapshot(db, job, result) {
  check(result?.validation?.valid === true, "Kiểm định lịch năm thất bại.");
  const { year, actor, id } = job;
  const { packed } = JSON.parse(job.request_json);
  const writes = [];
  const stamp = new Date().toISOString();
  let guard = "EXISTS(SELECT 1 FROM jobs WHERE id=? AND status='running')";
  const args = [id];
  if (packed) {
    guard += " AND NOT EXISTS(SELECT 1 FROM years WHERE year=?)";
    args.push(year);
    const { context, schedule } = await unpack(packed);
    assertSchedule(context, schedule);
    const { baseJson, rows } = splitContext(context);
    const demo = Number(context.warnings.some((s) => /synthetic/i.test(s)));
    writes.push(
      db
        .prepare(
          "INSERT INTO years(year,context_json,demo,input_status) VALUES(?,?,?,'ready')",
        )
        .bind(year, baseJson, demo),
      ...prepareDailyWrites(db, year, 0, rows),
      db
        .prepare(
          "INSERT INTO employee_profiles(year,employee_id,name) SELECT ?,CAST(key AS INTEGER),value FROM json_each(?)",
        )
        .bind(year, JSON.stringify(context.employees)),
      db
        .prepare(
          "INSERT INTO year_revisions(year,workflow,name,created_at,created_by) VALUES(?,'annual',?,?,?)",
        )
        .bind(year, "Nhập lịch năm đã kiểm định", stamp, actor),
    );
    for (const month of Object.keys(context.months).sort()) {
      const { digest, insert } = await monthVersion(db, month, schedule, actor);
      writes.push(
        insert,
        db
          .prepare(
            `INSERT INTO revision_months(revision_id,month,version_id)
        SELECT (SELECT id FROM year_revisions WHERE year=?),month,id FROM month_versions WHERE month=? AND digest=?`,
          )
          .bind(year, month, digest),
      );
    }
    writes.push(
      db
        .prepare(
          `UPDATE years SET current_revision_id=(SELECT id FROM year_revisions WHERE year=?1),
      base_revision_id=(SELECT id FROM year_revisions WHERE year=?1) WHERE year=?1`,
        )
        .bind(year),
    );
  } else {
    guard += " AND EXISTS(SELECT 1 FROM years WHERE year=? AND generation=?)";
    args.push(year, job.source_generation);
  }
  const label = packed ? "Đã nhập lịch năm" : "Đã kiểm định lịch năm";
  writes.push(
    db
      .prepare(
        `UPDATE jobs SET status='succeeded',request_json='{}',report_json=?,finished_at=?,
    applied=?,log=? WHERE id=?`,
      )
      .bind(
        JSON.stringify({ validation: result.validation }),
        stamp,
        Number(Boolean(packed)),
        label,
        id,
      ),
    db
      .prepare(
        "INSERT INTO events(created_at,actor,action,detail) VALUES(?,?,?,?)",
      )
      .bind(stamp, actor, label, String(year)),
  );
  await guardedWrite(db, guard, args, writes);
  return { ok: true };
}
