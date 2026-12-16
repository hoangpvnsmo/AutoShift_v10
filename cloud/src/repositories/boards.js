import { otherRole, showOther } from "./other.js";
import { eventData, reviewChecks } from "../services/review.js";
import { defaults, check } from "../services/catalog.js";
import {
  opened,
  liveRoster,
  shiftDay,
  dayInputs,
  boardChecks,
  monthlyTotals,
} from "../services/operations.js";

function today() {
  return new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
}
export async function operationIndex(db) {
  const [periods, events] = await db.batch([
    db.prepare(
      "SELECT month,current IS NOT NULL AS live,is_open,deadline,revision FROM operation_months ORDER BY month DESC",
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

export async function readBoard(db, month, channel, checkChannel = channel, includeOther = true) {
  const proposed = channel === "proposed";
  const year = Number(month.slice(0, 4));
  const start = month + "-01";
  const before = shiftDay(start, -1);
  const after = new Date(Date.UTC(year, Number(month.slice(5)), 1)).toISOString().slice(0, 10);
  const sql = (text, ...args) => db.prepare(text).bind(...args);
  const [years, periods, events, requests, profiles, daily, registration, archived, policies, priorYears] =
    await db.batch([
      sql(
        `SELECT y.demo,y.context_json,r.version_id,v.schedule_json,s.request_generation
      FROM years y LEFT JOIN revision_months r ON r.revision_id=y.current_revision_id AND r.month=?1
      LEFT JOIN month_versions v ON v.id=r.version_id AND v.month=r.month
      LEFT JOIN month_states s ON s.month=?1 WHERE y.year=?2`,
        month,
        year,
      ),
      sql(
        `SELECT m.month,m.current,m.proposal,m.revision,m.epoch,m.is_open,m.deadline,m.imported,m.applied_generation,
      m.other_proposed,m.other_official,m.official_changes_json,m.proposal_changes_json,c.schedule_json AS official,p.schedule_json AS proposed
      FROM operation_months m LEFT JOIN month_versions c ON c.id=m.current AND c.month=m.month
      LEFT JOIN month_versions p ON p.id=m.proposal AND p.month=m.month WHERE m.month IN (?,?,?)`,
        before.slice(0, 7),
        month,
        after.slice(0, 7),
      ),
      sql(
        "SELECT id,epoch,action,actor,stamp,changes,filename FROM operation_events WHERE month=? AND channel=? ORDER BY id DESC",
        month,
        channel,
      ),
      sql(
        "SELECT id,actor,stamp,changes,waiting,status FROM operation_requests WHERE month=? AND channel=? AND status='pending' ORDER BY id DESC",
        month,
        channel,
      ),
      sql(
        `SELECT employee_id,name, ${otherRole} AS is_other FROM employee_profiles WHERE year=?`,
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
    ]);
  const yearRow = years.results[0];
  check(yearRow, "Không tìm thấy năm.", 404);
  const policy = JSON.parse(policies.results[0]?.value ?? "{}");
  const info = periods.results.find((p) => p.month === month) ?? {};
  const history = events.results.map((e) => ({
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
  const pending = requests.results.map((r) => ({
    ...r,
    changes: eventData(r.changes).changes,
    waiting: JSON.parse(r.waiting),
  }));
  const date = today();
  const version_id = proposed ? (info.proposal ?? yearRow.version_id) : (info.current ?? null);
  const meta = {
    revision: info.revision ?? 0,
    epoch: info.epoch ?? 0,
    opened: opened(info, date),
    deadline: info.deadline ?? null,
    published: Boolean(info.current),
    temporary: Boolean(info.proposal),
    imported: Boolean(info.imported),
    stale: Boolean(info.proposal && info.applied_generation !== (yearRow.request_generation ?? 0)),
    history,
    pending,
    confirm: policy.confirm_swaps ?? false,
    policyRevision: policy.revision ?? 0,
    today: date,
    month,
    version_id,
  };
  if (!version_id) return { ...meta, schedule: {} };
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
  const fallback = proposed && !info.proposal;
  const base = JSON.parse(fallback ? yearRow.schedule_json : info[channel]);
  check(
    base &&
      daily.results.length === (Date.parse(after) - Date.parse(start)) / 86400000 &&
      Object.keys(base).length === daily.results.length &&
      daily.results.every((d) => base[d.day]),
    "Lịch tháng không đầy đủ.",
    409,
  );
  const delta = JSON.parse((proposed ? info.proposal_changes_json : info.official_changes_json) ?? "{}");
  const {
    live,
    notes,
    abroad = {},
  } = liveRoster(
    base,
    fallback ? { _notes: delta._notes, _abroad: delta._abroad } : delta,
    registration.results,
  );
  const rules = { ...defaults, ...policy[checkChannel] };
  if(adjacent(after)){
    const next=await db.prepare("SELECT demands_json FROM year_context_days WHERE year=? AND day=?").bind(Number(after.slice(0,4)),after).first();
    const demands=JSON.parse(next?.demands_json??"{}");
    rules.nextPartners=[1,2,3].map(i=>demands[i]?.partners??rules.partners);
  }
  const people = {};
  const names = { ...ctx.employees };
  for (const p of profiles.results) names[p.employee_id] = p.name;
  const days = daily.results.map((d) => {
    const staff = JSON.parse(d.staff_json);
    for (const id of Object.keys(live[d.day])) {
      if (staff[id]) people[id] = { ...staff[id], id: Number(id), name: names[id] ?? id };
    }
    return dayInputs(d.day, staff, JSON.parse(d.demands_json), ctx.holidays, rules);
  });
  const employees = Object.values(people);
  const merge = { "1,3": "OFF", OFF: "1,3" },
    split = { 1: "3", 3: "1" };
  const checks = boardChecks(days, live, rules, adjacent(before), adjacent(after), names);
  const latest = history[0];
  if (latest?.epoch === meta.epoch && latest.exceptions?.length)
    await reviewChecks({ ...meta, days }, live, checks, { preview: true }, null, latest.exceptions);
  const view = {
    ...meta,
    kind: channel,
    year,
    demo: Boolean(yearRow.demo),
    quota_override: ctx.months[month].quota_override ?? null,
    schedule: live,
    before: base,
    swappable: ["1", "2", "3", "1,3", "OFF"],
    alternatives: {
      "1|3": merge,
      "3|1": merge,
      "1,3|OFF": split,
      "OFF|1,3": split,
    },
    status: info.current ? "published" : "draft",
    changed: changedCells(base, live, history),
    notes,
    abroad,
    registrations: proposed ? registration.results : [],
    days,
    employees,
    checks,
  };
  if (includeOther)
    showOther(view, profiles.results, proposed ? info.other_proposed : info.other_official, ctx.holidays);
  view.statistics = monthlyTotals(live, employees, ctx.holidays);
  return view;
}
