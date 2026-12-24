import { check } from "../services/catalog.js";
import { liveRoster } from "../services/operations.js";
import { otherAt, showOther } from "./other.js";
// Read all inputs for one request in the same D1 snapshot.
export async function readYearData(
  db,
  year,
  { schedule = false, annual = false, report = false, live = false, jobId = null } = {},
) {
  const query = (sql) => db.prepare(sql).bind(year);
  const statements = [
    query("SELECT * FROM years WHERE year=?"),
    query("SELECT employee_id,name,display_order FROM employee_profiles WHERE year=?"),
    db
      .prepare("SELECT payload_json FROM settings WHERE workflow=?")
      .bind("calendar:" + year),
  ];
  if (schedule)
    statements.push(
      query(
        "SELECT day,staff_json FROM year_context_days WHERE year=? ORDER BY day",
      ),
    );
  if (schedule) {
    const pendingOther =
      "EXISTS(SELECT 1 FROM jobs WHERE id=?4 AND year=?3 AND workflow='replan' AND applied=0)";
    statements.push(
      db
        .prepare(
          `
    SELECT r.month,v.schedule_json,o.proposal IS NOT NULL AS proposed,
      CASE WHEN ?1 THEN CASE WHEN o.current IS NOT NULL THEN o.official_changes_json
        WHEN stage.stage='PUBLISH_1' OR stage.id IS NULL THEN o.proposal_changes_json END END AS changes,
      CASE WHEN o.current IS NOT NULL THEN o.other_official
        WHEN stage.stage='PUBLISH_1' OR stage.id IS NULL OR NOT ?1 THEN o.other_proposed
        ELSE json_extract(reg.metadata_json,'$.other') END AS other_calendar,
      (SELECT json_group_array(employee_id) FROM employee_profiles
       WHERE year=y.year AND ${otherAt("r.month || '-01'", pendingOther)}) AS other_ids
    FROM years y
    JOIN revision_months r ON r.revision_id=CASE WHEN ?4 IS NULL THEN y.current_revision_id
      ELSE (SELECT result_id FROM jobs WHERE id=?4 AND year=?3 AND status='succeeded'
            AND workflow IN ('annual','replan','year_balance')) END
    LEFT JOIN month_states s ON s.month=r.month
    LEFT JOIN operation_months o ON o.month=r.month
    LEFT JOIN schedule_stages stage ON stage.id=o.active_stage_id
    LEFT JOIN schedule_stages reg ON reg.job_id=o.source_job AND reg.stage='REGISTRATION'
    JOIN month_versions v ON v.id=CASE WHEN ?1 THEN COALESCE(o.current,
      CASE WHEN stage.stage='PUBLISH_1' OR stage.id IS NULL THEN o.proposal END,s.published_id,r.version_id)
      WHEN ?2 THEN r.version_id
      ELSE COALESCE(s.published_id,r.version_id) END AND v.month=r.month
    WHERE y.year=?3 ORDER BY r.month`,
        )
        .bind(Number(report || live), Number(annual), year, jobId),
    );
  }
  if (report)
    statements.push(
      db
        .prepare(
          `SELECT o.month,o.other_official,o.official_changes_json,v.schedule_json FROM operation_months o
      JOIN month_versions v ON v.id=o.current AND v.month=o.month WHERE o.month LIKE ? ORDER BY o.month`,
        )
        .bind(year + "-%"),
      db
        .prepare(
          "SELECT day,employee_id,code,note FROM registrations WHERE month LIKE ? AND code IN ('CT','DT')",
        )
        .bind(year + "-%"),
      db
        .prepare(
          `SELECT e.month,e.action,e.changes,u.employee_id AS actor_id,u.role AS actor_role
      FROM operation_events e
      JOIN operation_months o ON o.month=e.month AND o.current IS NOT NULL AND o.epoch=e.epoch
      LEFT JOIN users u ON lower(u.username)=lower(e.actor)
      WHERE e.month LIKE ? AND e.channel='official'
        AND e.action IN ('Đổi ca','Đổi ca đã xác nhận','Sửa lịch','Hoàn tác')
      ORDER BY e.month,e.id ASC`,
        )
        .bind(year + "-%"),
    );
  if (jobId !== null)
    statements.push(
      db
        .prepare(
          "SELECT id,workflow,status,result_id,applied,result_context_patch FROM jobs WHERE id=? AND year=?",
        )
        .bind(jobId, year),
    );
  const results = await db.batch(statements);
  const job = jobId !== null ? results.pop().results[0] : null;
  const [
    years,
    profiles,
    calendar,
    days,
    versions,
    published,
    registrations,
    swapEvents,
  ] = results;
  const row = years.results[0];
  if (!row) return null;
  if (jobId !== null)
    check(
      job?.status === "succeeded" &&
        job.result_id &&
        ["annual", "replan", "year_balance"].includes(job.workflow),
      "Không tìm thấy phương án năm.",
      404,
    );
  const ctx = JSON.parse(row.context_json);
  const staff = Object.fromEntries(
    (days?.results ?? []).map((d) => [d.day, JSON.parse(d.staff_json)]),
  );
  if (job && !job.applied) {
    const { staff: patchedStaff, demands: _demands, ...rest } = JSON.parse(
      job.result_context_patch || "{}",
    );
    Object.assign(ctx, rest);
    if (patchedStaff) Object.assign(staff, patchedStaff);
  }
  const names = { ...ctx.employees };
  const roster = {};
  const directory = new Map(profiles.results.map(p => [p.employee_id, p.name]));
  for (const [id, name] of directory)
    if (Object.hasOwn(names, id)) names[id] = name;
  for (const v of versions?.results ?? []) {
    const base = JSON.parse(v.schedule_json);
    const cells = v.changes ? liveRoster(base, JSON.parse(v.changes), []).live : base;
    const others = JSON.parse(v.other_ids).map(id => {
      names[id] = directory.get(id);
      return { employee_id: id, name: names[id], is_other: true };
    });
    const employees = Object.keys(cells[v.month + "-01"] ?? {}).map(Number).map(id => ({ id }));
    showOther({ employees, schedule: cells }, others, v.other_calendar, ctx.holidays, staff);
    Object.assign(roster, cells);
  }
  return {
    row: job ? { ...row, current_revision_id: job.result_id } : row,
    ctx,
    names,
    displayOrder: report ? new Map(profiles.results.map(p=>[p.employee_id,p.display_order])) : undefined,
    proposed: report ? versions.results.filter(v => v.proposed).map(v => v.month) : undefined,
    published: published?.results,
    registrations: registrations?.results,
    swapEvents: swapEvents?.results,
    core: JSON.parse(calendar.results[0]?.payload_json ?? "[]"),
    staff,
    schedule: roster,
  };
}

export async function yearSummary(db, year) {
  const [years, states, history] = await db.batch([
    db
      .prepare(
        "SELECT year,generation,demo,base_revision_id,current_revision_id FROM years WHERE year=?",
      )
      .bind(year),
    db
      .prepare(
        `
      WITH RECURSIVE m(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM m WHERE n<12),
      dates AS (SELECT printf('%04d-%02d',?1,n) AS period FROM m),
      regs AS (SELECT month, COUNT(*) AS registration_count FROM registrations WHERE month LIKE printf('%04d-%%',?1) GROUP BY month)
      SELECT s.*,d.period, o.current,
        EXISTS(SELECT 1 FROM schedule_stages WHERE id=o.active_stage_id AND stage='PUBLISH_1') AS first_published,
        r.version_id IS NOT NULL AS planned,
        COALESCE(regs.registration_count,0) AS registration_count
      FROM dates d LEFT JOIN month_states s ON s.month=d.period
      LEFT JOIN operation_months o ON o.month=d.period
      LEFT JOIN regs ON regs.month=d.period
      LEFT JOIN revision_months r ON r.month=d.period AND r.revision_id=
        (SELECT current_revision_id FROM years WHERE year=?1)
      ORDER BY d.period`,
      )
      .bind(year),
    db
      .prepare("SELECT * FROM year_revisions WHERE year=? ORDER BY id DESC")
      .bind(year),
  ]);
  const row = years.results[0];
  if (!row) return null;
  return {
    ...row,
    demo: Boolean(row.demo),
    revisions: history.results,
    months: states.results.map(({ period, ...s }) => ({
      ...s,
      month: period,
      planned: Boolean(s.planned),
      first_published: Boolean(s.first_published),
      visible_kind: s.visible_kind ?? "year",
      visible_status: s.visible_status ?? "planned",
      repair_status: s.repair_status ?? "draft",
      request_generation: s.request_generation ?? 0,
    })),
  };
}

export function audit(db, user, action, detail, month = null) {
  return db
    .prepare(
      `INSERT INTO events(created_at,actor,actor_user_id,action,month,detail)
    VALUES(?,?,?,?,?,?)`,
    )
    .bind(
      new Date().toISOString(),
      user.username,
      user.id,
      action,
      month,
      detail,
    );
}

// A failed guard rolls back the whole batch, including the audit event.
export async function guardedWrite(db, condition, values, writes) {
  return db.batch([
    db
      .prepare(
        "INSERT INTO write_guard(id,ok) SELECT 1,0 WHERE NOT (" +
          condition +
          ")",
      )
      .bind(...values),
    ...writes,
  ]);
}

export async function monthVersion(db, month, schedule, actor) {
  const content = JSON.stringify(
    Object.fromEntries(
      Object.keys(schedule)
        .filter((d) => d.startsWith(month + "-"))
        .sort()
        .map((d) => [d, schedule[d]]),
    ),
  );
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(content),
  );
  const digest = Array.from(new Uint8Array(bytes), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
  return {
    digest,
    insert: db
      .prepare(
        "INSERT OR IGNORE INTO month_versions(month,digest,schedule_json,created_at,created_by) VALUES(?,?,?,?,?)",
      )
      .bind(month, digest, content, new Date().toISOString(), actor),
  };
}
