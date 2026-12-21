import { otherRole, showOther } from "./other.js";
import { check, defaults, CatalogError } from "../services/catalog.js";
import { vietnamToday } from "../services/years.js";
import { dayInputs, shiftDay } from "../services/operations.js";
import { annualTotals } from "../services/statistics.js";
import { isRepair } from "../services/planning.js";

export async function monthView(db, month, query) {
  const year = Number(month.slice(0, 4));
  const view = query.get("view") ?? "latest";
  const selected = query.has("job_id") ? Number(query.get("job_id")) : null;
  check(
    ["latest", "planning", "repair", "year"].includes(view) &&
      !query.has("record_id") &&
      (selected === null || (Number.isSafeInteger(selected) && selected > 0)),
    "Chọn đúng loại lịch kế hoạch.",
  );
  const [years, days, states, operations, profiles, registrations, jobs] =
    await db.batch([
      db
        .prepare(
          `SELECT y.*,r.version_id FROM years y LEFT JOIN revision_months r
      ON r.revision_id=y.current_revision_id AND r.month=? WHERE y.year=?`,
        )
        .bind(month, year),
      db
        .prepare(
          "SELECT * FROM year_context_days WHERE year=? AND day LIKE ? ORDER BY day",
        )
        .bind(year, month + "-%"),
      db.prepare("SELECT * FROM month_states WHERE month=?").bind(month),
      db
        .prepare(
          "SELECT (SELECT stage FROM schedule_stages WHERE id=active_stage_id) AS stage,other_proposed,other_official,revision,current,source_job,rollback_json IS NOT NULL AS undo FROM operation_months WHERE month=?",
        )
        .bind(month),
      db
        .prepare(`SELECT employee_id,name,job_title, ${otherRole} AS is_other FROM employee_profiles WHERE year=?`)
        .bind(month + "-01", year),
      db
        .prepare(
          "SELECT * FROM registrations WHERE month=? ORDER BY day,employee_id",
        )
        .bind(month),
      db
        .prepare(
          `SELECT id,workflow,month,status,result_id,applied,source_generation,request_generation,
      source_months_json,result_context_patch,
      (SELECT metadata_json FROM schedule_stages WHERE job_id=jobs.id AND stage='REGISTRATION') AS snapshot
      FROM jobs WHERE year=? AND
      (id=? OR id=(SELECT draft_job_id FROM month_states WHERE month=?))`,
        )
        .bind(year, selected, month),
    ]);
  const row = years.results[0];
  check(row, "Không tìm thấy năm.", 404);
  const op = operations.results[0];
  const state = {
    month,
    request_generation: 0,
    repair_status: "draft",
    visible_kind: "year",
    visible_status: "planned",
    ...states.results[0],
    operation_revision: op?.revision ?? 0,
    current: op?.current ?? null,
    source_job: op?.source_job ?? null,
    first_published: op?.stage === "PUBLISH_1",
    can_withdraw: Boolean(op?.undo && op.stage !== "PUBLISH_1"),
  };
  const draft = jobs.results.find((j) => j.id === state.draft_job_id);
  const ready = Boolean(
    draft?.status === "succeeded" &&
      draft.result_id === state.draft_id &&
      draft.request_generation === state.request_generation &&
      (draft.applied || draft.source_generation === row.generation),
  );
  const job = selected
    ? jobs.results.find((j) => j.id === selected)
    : view === "repair" || (view === "planning" && (ready || draft?.applied))
      ? draft
      : null;
  if (selected)
    check(
      job?.status === "succeeded" &&
        (!isRepair(job.workflow) || job.month === month),
      "Không có phương án cho tháng này.",
    );
  const repair = job && isRepair(job.workflow);
  const snapshot = repair && job.snapshot ? JSON.parse(job.snapshot) : null;
  const directory = snapshot?.profiles ?? profiles.results;
  let vid = view === "planning" ? state.published_id ?? row.version_id : state.visible_id ?? state.published_id ?? row.version_id;
  let kind = state.visible_kind,
    status = state.visible_status;
  let oldId = null;
  if (view === "year") {
    vid = snapshot?.revision_id
      ? await db.prepare("SELECT version_id FROM revision_months WHERE revision_id=? AND month=?")
        .bind(snapshot.revision_id, month).first("version_id")
      : row.version_id;
    kind = "year";
    status = "planned";
  }
  if (job && view !== "year") {
    vid = repair
      ? job.result_id
      : await db
          .prepare(
            "SELECT version_id FROM revision_months WHERE revision_id=? AND month=?",
          )
          .bind(job.result_id, month)
          .first("version_id");
    kind = repair ? "repair" : "year";
    status = job.applied && repair ? state.repair_status : "draft";
    oldId =
      JSON.parse(job.source_months_json)[month] ??
      (repair ? state.draft_source_id : null);
  }
  const versions = await db
    .prepare(
      "SELECT id,schedule_json FROM month_versions WHERE month=? AND id IN (?,?)",
    )
    .bind(month, vid ?? null, oldId ?? null)
    .all();
  const get = (id) =>
    JSON.parse(
      versions.results.find((v) => v.id === id)?.schedule_json ?? "{}",
    );
  const schedule = get(vid),
    before = oldId ? get(oldId) : schedule;
  const ctx = JSON.parse(row.context_json);
  ctx.staff = Object.fromEntries(
    days.results.map((r) => [r.day, JSON.parse(r.staff_json)]),
  );
  ctx.demands = Object.fromEntries(
    days.results.map((r) => [r.day, JSON.parse(r.demands_json)]),
  );
  if (job && !job.applied)
    Object.assign(ctx, JSON.parse(job.result_context_patch));
  ctx.days = days.results.map((r) => r.day);
  const names = { ...ctx.employees };
  const titles = {};
  for (const p of directory) {
    names[p.employee_id] = p.name;
    if (p.job_title != null) titles[p.employee_id] = p.job_title;
  }
  const people = {};
  // Match the source version, including Repair snapshots and January boundaries.
  const prior = shiftDay(month + "-01", -1);
  const prevMonth = prior.slice(0,7);
  let previous = ctx.boundary?.[prior] ?? {};
  if (vid) {
    const sameYearJob = job && prior.startsWith(year + "-");
    const source = sameYearJob && repair ? JSON.parse(job.source_months_json)[prevMonth] : null;
    const priorRow = await db.prepare(`SELECT v.schedule_json FROM years y
      LEFT JOIN revision_months r ON r.revision_id=COALESCE(?1,y.current_revision_id) AND r.month=?2
      LEFT JOIN month_states s ON s.month=?2
      JOIN month_versions v ON v.month=?2 AND v.id=CASE WHEN ?3 THEN ?4
        WHEN ?5 THEN r.version_id ELSE COALESCE(s.published_id,r.version_id) END
      WHERE y.year=?6`).bind(sameYearJob && !repair ? job.result_id : null, prevMonth,
        Number(!!sameYearJob && !!repair),source ?? null,Number(view==="year" || !!sameYearJob),
        Number(prior.slice(0,4))).first();
    if (priorRow) previous = JSON.parse(priorRow.schedule_json)[prior] ?? {};
  }
  const inputs = ctx.days.map((day) => {
    for (const [id, p] of Object.entries(ctx.staff[day])) {
      if (!people[id] && p.role !== "INACTIVE")
        people[id] = {
          ...p,
          id: Number(id),
          name: names[id] ?? id,
          ...(titles[id] ? { job_title: titles[id] } : {}),
        };
    }
    if (!vid && !ctx.demands[day][1])
      return {
        date: day,
        day: Number(day.slice(-2)),
        weekday: (new Date(day).getUTCDay() + 6) % 7,
        holiday: ctx.holidays[day] ?? null,
      };
    return dayInputs(
      day,
      ctx.staff[day],
      ctx.demands[day],
      ctx.holidays,
      defaults,
    );
  });
  for (const cells of Object.values(schedule))
    for (const id of Object.keys(cells)) {
      people[id] ??= {
        id: Number(id),
        employee_id: Number(id),
        name: names[id] ?? id,
        role: "SHIFT",
        leader: false,
      };
    }
  let warning = "";
  function stats(cells) {
    if (!Object.keys(cells).length) return [];
    try {
      const today = vietnamToday();
      return annualTotals(
        {
          ctx,
          staff: ctx.staff,
          names,
          schedule: cells,
          row: { current_revision_id: vid },
        },
        today,
      ).map((s) => ({
        ...s,
        month,
        standard_work: s.quota_complete ? s.standard_work : null,
      }));
    } catch (e) {
      if (!(e instanceof CatalogError)) throw e;
      warning =
        "Bản lịch cũ khác cơ cấu nhân sự hiện tại. Không tính lại công.";
      return [];
    }
  }
  const employees = Object.values(people);
  const other = view === "year" ? "{}" : snapshot ? JSON.stringify(snapshot.other) : op?.current ? op.other_official : op?.other_proposed;
  showOther({ employees, schedule, before }, directory, other, ctx.holidays, ctx.staff);
  return {
    year,
    month,
    version_id: vid ?? null,
    kind,
    status,
    state,
    days: inputs,
    previous,
    employees,
    schedule,
    before,
    registrations: snapshot?.registrations ?? registrations.results,
    registration_snapshot: Boolean(snapshot),
    statistics: stats(schedule),
    before_statistics: repair ? stats(before) : [],
    statistics_warning: warning,
    generation: row.generation,
    demo: Boolean(row.demo),
    draft_ready: ready,
    repair_job_id: repair ? job.id : null,
    registrations_changed: Boolean(
      (repair ? job : draft) &&
        (repair ? job : draft).request_generation !== state.request_generation,
    ),
  };
}
