import { otherRole, showOther } from "./other.js";
import { eventData, reviewChecks } from "../services/review.js";
import { defaults, check } from "../services/catalog.js";
import { vietnamToday as today } from "../services/years.js";
import {
  opened,
  liveRoster,
  shiftDay,
  dayInputs,
  boardChecks,
  monthlyTotals,
} from "../services/operations.js";
export async function operationIndex(db) {
  const [periods, events] = await db.batch([
    db.prepare(
      "SELECT month,current IS NOT NULL AS live,EXISTS(SELECT 1 FROM schedule_stages WHERE id=active_stage_id AND stage='PUBLISH_1') AS locked,is_visible,is_open,open_from,deadline,revision FROM operation_months ORDER BY month DESC",
    ),
    db.prepare("SELECT max(id) AS stamp FROM events"),
  ]);
  const date = today();
  const months = periods.results.map((r) => ({
    ...r,
    opened: opened({ ...r, current: r.live }, date),
  }));
  return {
    months,
    latest: months.find((m) => m.live)?.month ?? null,
    stamp: events.results[0].stamp,
    today: date,
  };
}

function changedCells(base, live, events) {
  const changed = {};
  for (const [day, row] of Object.entries(live)) {
    for (const [id, code] of Object.entries(row)) {
      const old = base[day][id];
      if (old === code) continue;
      const event = events.find((e) =>
        e.changes.some((c) => c.day === day && c.employee_id === Number(id)),
      );
      changed[day + ":" + id] = {
        old,
        actor: event?.actor ?? "Trước nâng cấp",
        stamp: event?.stamp ?? null,
      };
    }
  }
  return changed;
}

export async function readBoard(db, month, channel, checkChannel = channel, includeOther = true, screen = "", archiveId = null) {
  const proposed = channel === "proposed";
  const year = Number(month.slice(0, 4));
  const start = month + "-01";
  const before = shiftDay(start, -1);
  const after = new Date(Date.UTC(year, Number(month.slice(5)), 1)).toISOString().slice(0, 10);
  const sql = (text, ...args) => db.prepare(text).bind(...args);
  const [years, periods, events, profiles, daily, registration, archived, policies, priorYears, versions] =
    await db.batch([
      sql(
        `SELECT y.demo,y.context_json,COALESCE(CASE WHEN ?3 THEN s.published_id END,r.version_id) AS version_id,v.schedule_json,s.request_generation
      FROM years y LEFT JOIN revision_months r ON r.revision_id=y.current_revision_id AND r.month=?1
      LEFT JOIN month_states s ON s.month=?1
      LEFT JOIN month_versions v ON v.id=COALESCE(CASE WHEN ?3 THEN s.published_id END,r.version_id) AND v.month=r.month WHERE y.year=?2`,
        month,
        year,
        Number(screen === "registration"),
      ),
      sql(
        `SELECT m.month,m.current,m.proposal,m.source_job,m.active_stage_id,
      (SELECT stage FROM schedule_stages WHERE id=m.active_stage_id) AS stage,m.revision,m.epoch,m.is_visible,m.is_open,m.open_from,m.deadline,m.imported,m.applied_generation,
      m.other_proposed,m.other_official,m.official_changes_json,m.proposal_changes_json,c.schedule_json AS official,p.schedule_json AS proposed
      FROM operation_months m LEFT JOIN month_versions c ON c.id=m.current AND c.month=m.month
      LEFT JOIN month_versions p ON p.id=m.proposal AND p.month=m.month WHERE m.month IN (?,?,?)`,
        before.slice(0, 7),
        month,
        after.slice(0, 7),
      ),
      sql(
        "SELECT id,stage_id,epoch,action,actor,stamp,changes,filename FROM operation_events WHERE month=? AND channel=? ORDER BY id DESC",
        month,
        screen === "final" ? "official" : channel,
      ),
      sql(
        `SELECT employee_id,name,job_title, ${otherRole} AS is_other FROM employee_profiles WHERE year=?`,
        start,
        year,
      ),
      sql(
        "SELECT day,staff_json,demands_json FROM year_context_days WHERE year=? AND day>=? AND day<? ORDER BY day",
        year,
        start,
        after,
      ),
      sql("SELECT * FROM registrations WHERE month=? ORDER BY day,employee_id", month),
      sql(
        "SELECT -id AS id,0 AS epoch,created_by AS actor,created_at AS stamp,filename FROM month_records WHERE month=? AND file_data IS NOT NULL ORDER BY id DESC",
        month,
      ),
      db.prepare("SELECT value FROM web_meta WHERE key='operating_policy'"),
      sql("SELECT 1 FROM years WHERE year=?", Number(before.slice(0, 4))),
      ...(archiveId ? [sql(`WITH RECURSIVE chain(id) AS (
        SELECT id FROM schedule_stages WHERE month=?1 AND id=?2 AND recalled_at IS NOT NULL
        UNION SELECT s.source_id FROM schedule_stages s JOIN chain c ON c.id=s.id WHERE s.month=?1
      ) SELECT s.*,v.schedule_json FROM chain c JOIN schedule_stages s ON s.id=c.id
        JOIN month_versions v ON v.id=s.version_id AND v.month=s.month WHERE s.month=?1`,month,archiveId)]
      : screen && screen !== "registration" ? [sql(`SELECT s.*,v.schedule_json FROM operation_months o
        JOIN schedule_stages s ON s.month=o.month JOIN month_versions v ON v.id=s.version_id
        WHERE o.month=? AND s.recalled_at IS NULL AND
          (s.stage IN ('PUBLISH_1','PUBLISH_2') OR (s.job_id=o.source_job AND s.stage IN ('REGISTRATION','REPAIR')))`,month)] : []),
    ]);
  const yearRow = years.results[0];
  check(yearRow, "Không tìm thấy năm.", 404);
  const policy = JSON.parse(policies.results[0]?.value ?? "{}");
  const info = periods.results.find((p) => p.month === month) ?? {};
  const phase = info.current ? "final" : info.stage === "PUBLISH_1" ? "swap" : info.proposal ? "review" : "registration";
  const stages = Object.fromEntries((versions?.results ?? []).map(s => [s.stage,s]));
  const {REGISTRATION: input, REPAIR: repair, PUBLISH_1: first, PUBLISH_2: last} = stages;
  const frozen = screen === "optimized" ? repair : screen === "first" ? first : last;
  if (archiveId) check(frozen?.id === archiveId, "Sai mốc lịch đã thu hồi.", 404);
  const working = !archiveId && ((screen === "first" && phase === "review") || (screen === "second" && phase === "swap"));
  const register = screen === "registration";
  const locked = screen && !working && !register;
  const saved = locked ? JSON.parse(frozen?.metadata_json ?? "{}") : {};
  let history = events.results.map((e) => ({
    ...e,
    ...eventData(e.changes),
  }));
  if (proposed)
    history.push(
      ...archived.results.map((e) => ({
        ...e,
        changes: [],
        action: "Lịch lãnh đạo trước nâng cấp",
      })),
    );
  const date = today();
  const version_id = register ? yearRow.version_id : locked ? frozen?.version_id :
    proposed ? (info.proposal ?? yearRow.version_id) : (info.current ?? null);
  if (screen) {
    const source = screen === "first" ? repair : screen === "second" ? first : null;
    if (locked && frozen?.created_at && screen !== "actual")
      history = history.filter(e => e.stamp <= frozen.created_at);
    history = register || screen === "optimized" ? [] : history.filter(e =>
      screen === "actual" ? e.stage_id === last.id :
      screen === "final" ? e.stage_id === last?.id && e.action === "Công bố chính thức"
        : (e.stage_id === (source?.id ?? null) && e.action !== "Thu hồi lần 1") || (e.stage_id === frozen?.id && e.action.startsWith("Công bố")));
  }
  const meta = {
    phase,
    archiveId,
    revision: info.revision ?? 0,
    epoch: info.epoch ?? 0,
    visible: info.is_visible !== 0,
    opened: opened(info, date),
    open_from: info.open_from ?? null,
    deadline: info.deadline ?? null,
    published: Boolean(info.current),
    temporary: Boolean(info.proposal),
    imported: Boolean(info.imported),
    stale: Boolean(info.proposal && info.applied_generation !== (yearRow.request_generation ?? 0)),
    history,
    policyRevision: policy.revision ?? 0,
    today: date,
    month,
    version_id,
  };
  if (!version_id) return { ...meta, version_id:null, history:[], schedule: {} };
  const ctx = JSON.parse(yearRow.context_json);
  function adjacent(day) {
    const other = periods.results.find((p) => p.month === day.slice(0, 7));
    const active = other?.current
      ? "official"
      : checkChannel === "proposed" && other?.proposal
        ? "proposed"
        : null;
    if (!active)
      return day < ctx.start && (!priorYears.results.length || ctx.boundary_sources?.[day]==='MANUAL') && Object.keys(ctx.boundary[day] ?? {}).length
        ? ctx.boundary[day]
        : null;
    const delta = JSON.parse(
      active === "official" ? other.official_changes_json : other.proposal_changes_json,
    );
    return liveRoster(JSON.parse(other[active]), delta, []).live[day];
  }
  const fallback = register || (!locked && proposed && !info.proposal);
  const base = JSON.parse(locked ? frozen.schedule_json : fallback ? yearRow.schedule_json : info[channel]);
  check(
    base &&
      daily.results.length === (Date.parse(after) - Date.parse(start)) / 86400000 &&
      Object.keys(base).length === daily.results.length &&
      daily.results.every((d) => base[d.day]),
    "Lịch tháng không đầy đủ.",
    409,
  );
  const profileSnapshot = JSON.parse(input?.metadata_json ?? "{}");
  const delta = screen === "actual" ? saved.at_recall.changes
    : register ? {}
    : locked ? { _notes: saved.notes, _abroad: saved.abroad }
    : JSON.parse((proposed ? info.proposal_changes_json : info.official_changes_json) ?? "{}");
  const {
    live,
    notes,
    abroad = {},
  } = liveRoster(
    base,
    fallback ? { _notes: delta._notes, _abroad: delta._abroad } : delta,
    locked ? (screen === "optimized" ? profileSnapshot.registrations ?? [] : []) : registration.results,
  );
  const rules = { ...defaults, ...policy[checkChannel] };
  if(adjacent(after)){
    const next=await db.prepare("SELECT demands_json FROM year_context_days WHERE year=? AND day=?").bind(Number(after.slice(0,4)),after).first();
    const demands=JSON.parse(next?.demands_json??"{}");
    rules.nextPartners=[1,2,3].map(i=>demands[i]?.partners??rules.partners);
  }
  const people = {};
  const names = { ...ctx.employees };
  const titles = {};
  const directory = locked ? profileSnapshot.profiles ?? profiles.results : profiles.results;
  for (const p of directory) {
    names[p.employee_id] = p.name;
    if (p.job_title != null) titles[p.employee_id] = p.job_title;
  }
  const days = daily.results.map((d) => {
    const staff = JSON.parse(d.staff_json);
    for (const id of Object.keys(live[d.day])) {
      if (staff[id])
        people[id] = {
          ...staff[id],
          id: Number(id),
          name: names[id] ?? id,
          ...(titles[id] ? { job_title: titles[id] } : {}),
        };
    }
    return dayInputs(d.day, staff, JSON.parse(d.demands_json), ctx.holidays, rules);
  });
  const employees = Object.values(people);
  const merge = { "1,3": "OFF", OFF: "1,3" },
    split = { 1: "3", 3: "1" };
  const checks = boardChecks(days, live, rules, adjacent(before), adjacent(after), names);
  const latest = history[0];
  const grants = locked ? saved.exceptions : latest?.epoch === meta.epoch ? latest.exceptions : [];
  if (grants?.length)
    await reviewChecks({ ...meta, days }, live, checks, { preview: true }, null, grants);
  const view = {
    ...meta,
    kind: channel,
    year,
    demo: Boolean(yearRow.demo),
    shift_hours: ctx.months[month].rules?.shift_hours ?? {},
    quota_override: ctx.months[month].quota_override ?? null,
    schedule: live,
    before: base,
    swappable: proposed ? ["1", "2", "3", "OFF"] : ["1", "2", "3", "1,3", "OFF"],
    alternatives: proposed
      ? {}
      : {
          "1|3": merge,
          "3|1": merge,
          "1,3|OFF": split,
          "OFF|1,3": split,
        },
    status: info.current ? "published" : "draft",
    changed: changedCells(base, live, history),
    notes,
    abroad,
    registrations: proposed && (!screen || register) ? registration.results : [],
    days,
    employees,
    checks,
  };
  if (includeOther) {
    const other = screen === "actual" ? JSON.stringify(saved.at_recall.other) : locked ? JSON.stringify(saved.other ?? profileSnapshot.other ?? {}) :
      register ? "{}" : proposed ? info.other_proposed : info.other_official;
    showOther(view, directory, other, ctx.holidays);
    const prior = screen === "actual" ? last : screen === "first" ? repair : screen === "second" ? first : null;
    if (prior) {
      const previous = { employees: [], schedule: JSON.parse(prior.schedule_json) };
      showOther(previous, directory, JSON.stringify(JSON.parse(prior.metadata_json).other ?? profileSnapshot.other ?? {}), ctx.holidays);
      view.before = previous.schedule;
      view.changed = changedCells(previous.schedule, live, history);
    }
  }
  view.statistics = monthlyTotals(live, employees, ctx.holidays);
  return view;
}
