import { check } from "./catalog.js";

export const duties = { 1: ["1"], 2: ["2"], 3: ["3"], "1,3": ["1", "3"] };
export const shiftDay = (day, n) => new Date(Date.parse(day) + 86400000 * n).toISOString().slice(0, 10);
export const opened = (row, today) =>
  Boolean(
    row.is_visible !== 0 && (row.is_open ?? true) &&
      !row.current &&
      (!row.open_from || row.open_from <= today) &&
      (!row.deadline || row.deadline >= today),
  );

export function liveRoster(base, delta, registrations) {
  const { _notes, _abroad, ...patch } = delta;
  const live = { ...base };
  for (const [day, changes] of Object.entries(patch)) {
    check(
      Object.hasOwn(base, day) && Object.keys(changes).every((id) => Object.hasOwn(base[day], id)),
      "Ô thay đổi nằm ngoài lịch gốc.",
      409,
    );
    live[day] = { ...base[day], ...changes };
  }
  const notes = {},
    abroad = {};
  for (const r of registrations) {
    if (r.abroad != null && live[r.day]?.[r.employee_id] === r.code)
      abroad[r.day + ":" + r.employee_id] = Boolean(r.abroad);
    if (r.note && ["CT", "DT"].includes(r.code) && live[r.day]?.[r.employee_id] === r.code)
      notes[r.day + ":" + r.employee_id] = r.note.trim();
  }
  Object.assign(abroad, _abroad);
  return { live, ...(Object.keys(abroad).length ? { abroad } : {}), notes: { ...notes, ..._notes } };
}

export function dayInputs(day, staff, demands, holidays, rules) {
  check(staff && demands && [1, 2, 3].every((i) => demands[i]), "Thiếu dữ liệu định biên.", 409);
  return {
    date: day,
    day: Number(day.slice(-2)),
    weekday: (new Date(day).getUTCDay() + 6) % 7,
    holiday: holidays[day] ?? null,
    leader_ids: Object.keys(staff)
      .filter((i) => staff[i].leader)
      .map(Number),
    staffing: [1, 2, 3].map((i) => ({
      minimum: demands[i].min_staff,
      exact: demands[i].partners!=null ? demands[i].exact_staff : rules.headcount ?? demands[i].exact_staff,
      leaders: demands[i].partners!=null ? demands[i].min_leaders : rules.leaders ?? demands[i].min_leaders,
      partners: demands[i].partners ?? rules.partners,
    })),
  };
}

export function boardChecks(days, schedule, rules, previous, following, names = {}) {
  const issues = [],
    counts = {};
  const rows = [
    { rule: "leader", label: "Phụ trách", excel: "Check_ĐĐVPT", shift: 0 },
    {
      rule: "overlap",
      label: "Gối ca",
      excel: "Check_gối ca (rule 2)",
      shift: 0,
    },
    ...[1, 2, 3].map((shift) => ({
      rule: "staffing",
      label: "Tổng ca " + shift,
      excel: "Tổng số ca " + shift,
      shift,
    })),
  ];
  function issue(day, shift, rule, message) {
    if (rules[rule] !== "off")
      issues.push({
        day,
        shift,
        rule,
        message,
        level: shift ? rules[rule] : "warn",
      });
  }
  const hasRoster = (r) => (r && Object.keys(r).length ? r : null);
  let prior = hasRoster(previous);
  const next = hasRoster(following);
  function assigned(row, shift) {
    return Object.keys(row).filter((id) => duties[row[id]]?.includes(String(shift)));
  }
  function overlap(day, shift, ids, required=rules.partners) {
    if (!prior) return;
    const n = ids.filter((i) => Object.hasOwn(duties, prior[i])).length;
    if (n < required) issue(day, shift, "overlap", `Gối ca ${n}/${required} người.`);
  }
  function rest31(day, row) {
    if (!prior) return;
    const bad = assigned(row, 1).filter((i) => duties[prior[i]]?.includes("3"));
    if (bad.length)
      issue(day, 1, "rest_3_1", `Ca 3 sang ca 1: ${bad.map((i) => names[i] ?? "#" + i).join(", ")}.`);
  }
  for (const { date, leader_ids, staffing } of days) {
    const row = schedule[date];
    counts[date] = [];
    if (!prior) issue(date, 0, "overlap", "Chưa có lịch ngày trước để kiểm tra gối ca.");
    rest31(date, row);
    for (const shift of [1, 2, 3]) {
      const q = staffing[shift - 1];
      const ids = assigned(row, shift);
      const n = ids.length;
      counts[date].push(n);
      const leaders = ids.filter((id) => leader_ids.includes(Number(id))).length;
      if (leaders < q.leaders) issue(date, shift, "leader", `Phụ trách ${leaders}/${q.leaders} người.`);
      overlap(date, shift, ids, q.partners);
      if (q.exact != null && n !== q.exact)
        issue(date, shift, "staffing", `Có ${n} người, cần đúng ${q.exact}.`);
      if (q.exact == null && n < q.minimum)
        issue(date, shift, "staffing", `Có ${n} người, tối thiểu ${q.minimum}.`);
    }
    prior = row;
  }
  if (next) {
    const day = shiftDay(days.at(-1).date, 1);
    for (const shift of [1, 2, 3]) overlap(day, shift, assigned(next, shift),rules.nextPartners?.[shift-1]);
    rest31(day, next);
  }
  return {
    issues,
    counts,
    rules,
    rows,
    previous: previous ?? {},
    following: following ?? {},
  };
}

export function monthlyTotals(schedule, people, holidays) {
  return people.map(({ id }) => {
    let basic_work = 0,
      holiday_work = 0;
    const counts = { 1: 0, 2: 0, 3: 0 };
    for (const [day, row] of Object.entries(schedule)) {
      const code = row[id];
      const shifts = duties[code] ?? [];
      for (const s of shifts) counts[s]++;
      if (!shifts.length && code) counts[code] = (counts[code] ?? 0) + 1;
      basic_work += shifts.length + Number(["T", "CT", "DT", "LD", "P"].includes(code));
      if (Object.hasOwn(holidays, day)) holiday_work += shifts.length;
    }
    return { employee_id: id, counts, basic_work, holiday_work };
  });
}
