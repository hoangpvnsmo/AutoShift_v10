import { check, integer } from "./catalog.js";
import { liveRoster, shiftDay } from "./operations.js";

const metrics = {
  ct_runs: "CT (đợt)",
  ct_days: "CT (ngày)",
  dt_runs: "ĐT (đợt)",
  dt_days: "ĐT (ngày)",
  total: "CT + ĐT (ngày)",
};
const labels = { CT: "CT", DT: "ĐT" };
const groups = { SHIFT: "Đi ca toàn phần", ADMIN: "Đi ca bán phần", OTHER: "Khác" };

export function buildReport(
  { row, names, staff, published, registrations, schedule, displayOrder, proposed },
  periods,
  query,
) {
  const year = row.year;
  const month = query.get("month");
  const employee = query.get("employee");
  const group = query.get("group");
  const filter = query.get("code");
  check(
    !["true", "1"].includes(query.get("excel")),
    "Chưa hỗ trợ xuất báo cáo Excel trên Cloud.",
    501,
  );
  check(
    (month === null || integer(Number(month), 1, 12)) &&
      (employee === null || Number.isSafeInteger(Number(employee))) &&
      (group === null || Object.hasOwn(groups, group)) &&
      (filter === null || Object.hasOwn(labels, filter)),
  );
  const period = month
    ? year + "-" + String(Number(month)).padStart(2, "0")
    : String(year);
  const summary = new Map(),
    last = new Map(),
    details = [];
  const empty = () =>
    Object.fromEntries(Object.keys(metrics).map((k) => [k, 0]));
  const totals = empty();
  for (const publishedMonth of published) {
    if (!publishedMonth.month.startsWith(period)) continue;
    const { live, notes } = liveRoster(
      JSON.parse(publishedMonth.schedule_json),
      JSON.parse(publishedMonth.official_changes_json),
      registrations,
    );
    const other = JSON.parse(publishedMonth.other_official ?? "{}");
    for (const day of Object.keys(live).sort()) {
      for (const [id, p] of Object.entries(staff[day] ?? {})) {
        if (p.role !== "OTHER" || Object.hasOwn(live[day], id)) continue;
        live[day][id] = schedule[day][id];
        const key = day + ":" + id;
        notes[key] = other[key]?.note ?? "";
      }
      for (const [id, code] of Object.entries(live[day])) {
        const employee_id = Number(id),
          name = names[id] ?? id;
        if (
          (employee !== null && employee_id !== Number(employee)) ||
          (group && staff[day]?.[id]?.role !== group)
        )
          continue;
        if (!summary.has(id))
          summary.set(id, { employee_id, name, ...empty() });
        const item = summary.get(id);
        if (!Object.hasOwn(labels, code)) continue;
        const note = notes[day + ":" + id] ?? "";
        const prev = last.get(id);
        if (
          prev &&
          prev.end === shiftDay(day, -1) &&
          prev.code === code &&
          prev.note === note
        ) {
          prev.end = day;
          prev.days++;
        } else {
          const entry = {
            employee_id,
            name,
            code,
            start: day,
            end: day,
            days: 1,
            note,
          };
          last.set(id, entry);
          details.push(entry);
          item[code.toLowerCase() + "_runs"]++;
        }
        item[code.toLowerCase() + "_days"]++;
        item.total++;
      }
    }
  }
  for (const item of summary.values())
    for (const key of Object.keys(metrics)) totals[key] += item[key];
  const rank = p => displayOrder?.get(p.employee_id ?? p.id) ?? Number.MAX_SAFE_INTEGER;
  const byPerson = (a,b) => rank(a)-rank(b);
  const select = rows => rows.filter(r => employee === null || r.employee_id === Number(employee)).sort(byPerson);
  return {
    year,
    period,
    group: group ? groups[group] : null,
    code: filter ? labels[filter] : null,
    months: published.map((m) => m.month),
    people: Object.entries(names).map(([id, name]) => ({
      id: Number(id),
      name,
    })).sort(byPerson),
    proposed,
    today: periods.today,
    missing: periods.missing,
    past: select(periods.past),
    future: select(periods.future),
    annual: select(periods.annual),
    metrics,
    summary: [...summary.values()].sort(byPerson),
    totals,
    details: details.filter((d) => !filter || d.code === filter).sort(byPerson),
  };
}
