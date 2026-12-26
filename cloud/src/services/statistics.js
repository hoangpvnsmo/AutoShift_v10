import { standardDays } from "./years.js";
import { duties } from "./operations.js";
import { check } from "./catalog.js";

const shiftMinutes = { 1: 45, 2: 30, 3: 30 };
const codes = ["1", "2", "3", "BKD", "CT", "DT", "LD", "P", "OFF", "T"];

function activeSwaps(events, published) {
  const byMonth = new Map();
  for (const e of events ?? []) {
    let stack = byMonth.get(e.month);
    if (!stack) byMonth.set(e.month, (stack = []));
    if (e.action === "Hoàn tác") stack.pop();
    else stack.push(e);
  }

  const swaps = [];
  const key = (c) => c.day + ":" + c.employee_id;
  for (const { month, schedule_json } of published) {
    const stack = byMonth.get(month);
    if (!stack?.length) continue;
    const base = schedule_json ? JSON.parse(schedule_json) : {};
    const restored = new Set();
    // Walk backwards so a return to the published shift cancels only earlier
    // changes to that cell, even when another person restored it.
    for (const e of stack.reverse()) {
      const raw = typeof e.changes === "string" ? JSON.parse(e.changes) : e.changes;
      const list = Array.isArray(raw) ? raw : (raw?.changes ?? []);
      for (const c of list) {
        if (c.code != null && c.code === base[c.day]?.[c.employee_id]) restored.add(key(c));
      }
      if (e.action === "Sửa lịch" || e.actor_id == null) continue;
      const mine = list.filter((c) => Number(c.employee_id) === Number(e.actor_id));
      const source = e.actor_role === "admin" || mine.length ? mine : list;
      const days = source.filter((c) => !restored.has(key(c))).map((c) => c.day);
      if (days.length) swaps.push({ employee_id: Number(e.actor_id), day: days.sort()[0] });
    }
  }
  return swaps;
}

export function workPeriods(data, today, month = null) {
  const year = data.row.year ?? data.ctx.days[0]?.slice(0, 4);
  const monthNum = month !== null && month !== "" ? Number(month) : null;
  const monthPrefix =
    monthNum !== null && Number.isSafeInteger(monthNum) && monthNum >= 1 && monthNum <= 12
      ? `${year}-${String(monthNum).padStart(2, "0")}`
      : null;
  const days = monthPrefix ? data.ctx.days.filter((d) => d.startsWith(monthPrefix)) : data.ctx.days;
  const official = new Set(data.published.map(m => m.month));
  const missing = new Set(days.filter(d => d < today && !official.has(d.slice(0, 7))).map(d => d.slice(0, 7)));
  const elapsed = standardDays({ ...data.ctx, days: days.filter(d => d < today) }, today.slice(0, 7));
  const swaps = activeSwaps(data.swapEvents, data.published);
  const totals = period => annualTotals(data, today, { period, missing, elapsed, swaps, monthPrefix });
  return { today, missing: [...missing], past: totals("past"), future: totals("future"), annual: totals("annual") };
}

export function annualTotals(
  { ctx, names, staff, schedule, row },
  today,
  window,
  operational = Boolean(window),
) {
  if (row.current_revision_id === null) return [];
  const invalid = "Lịch không khớp với dữ liệu nhân sự của năm.";
  check(Object.keys(schedule).length === ctx.days.length, invalid, 409);
  const includes = (day) =>
    !window ||
    ((!window.monthPrefix || day.startsWith(window.monthPrefix)) &&
      (day < today
        ? window.period !== "future" && !window.missing.has(day.slice(0, 7))
        : window.period !== "past"));
  const totals = new Map();
  const extra = new Map();
  for (const task of ctx.overtime_entries) {
    if (task.status !== "CONFIRMED" || !includes(task.day)) continue;
    const key = (window ? task.day : task.day.slice(0, 7)) + "/" + task.employee_id;
    extra.set(key, (extra.get(key) ?? 0) + task.minutes);
  }
  for (const day of ctx.days) {
    if (!includes(day)) continue;
    const cells = schedule[day];
    const month = day.slice(0, 7);
    check(
      cells &&
        staff[day] &&
        Object.keys(cells).length ===
          Object.values(staff[day]).filter((p) => p.role !== "INACTIVE").length,
      invalid,
      409,
    );
    for (const [id, code] of Object.entries(cells)) {
      const role = staff[day][id]?.role;
      check(
        ["SHIFT", "ADMIN", "OTHER"].includes(role) &&
          (codes.includes(code) || ((operational || role === "OTHER") && code === "1,3")),
        invalid,
        409,
      );
      if (!totals.has(id))
        totals.set(id, {
          employee_id: Number(id),
          name: names[id] ?? id,
          basic_work: 0,
          standard_work: 0,
          holiday_work: 0,
          past_work: 0,
          future_work: 0,
          shift_ot_minutes: 0,
          monthly_shift_ot: {},
          task_ot_minutes: 0,
          quota_complete: !window || window.period === "future" || !window.missing.size,
          counts: Object.fromEntries(codes.map((c) => [c, 0])),
          lastMonth: null,
        });
      const item = totals.get(id);
      if (window && role !== "OTHER") item.task_ot_minutes += extra.get(day + "/" + id) ?? 0;
      const current = window && month === today.slice(0, 7);
      const bucket = current && day < today ? month + "-past" : month;
      if (item.lastMonth !== bucket) {
        const quota = role === "OTHER"
          ? ctx.months[month]?.standard_work
          : ctx.standard_work[month]?.[id];
        if (quota == null) item.quota_complete = false;
        else if (current) {
          // Keep monthly overrides intact, including when today is the first day.
          const past = Math.min(quota, window.elapsed);
          item.standard_work += day < today ? past : quota - past;
        } else item.standard_work += quota;
        if (!window && role !== "OTHER") item.task_ot_minutes += extra.get(month + "/" + id) ?? 0;
        item.lastMonth = bucket;
      }
      // Operational doubles count both duties without extending the solver domain.
      for (const part of duties[code] ?? [code]) {
        item.counts[part]++;
        if (Object.hasOwn(shiftMinutes, part)) {
          if (role === "SHIFT") {
            item.shift_ot_minutes += shiftMinutes[part];
            item.monthly_shift_ot[month] =
              (item.monthly_shift_ot[month] ?? 0) + shiftMinutes[part];
          }
          if (Object.hasOwn(ctx.holidays, day)) item.holiday_work++;
        }
        if (part !== "OFF" && part !== "BKD") {
          item.basic_work++;
          if (day < today) item.past_work++;
          else item.future_work++;
        }
      }
    }
  }
  const swaps = new Map();
  if (window?.swaps) {
    for (const s of window.swaps) {
      if (!includes(s.day)) continue;
      swaps.set(s.employee_id, (swaps.get(s.employee_id) ?? 0) + 1);
    }
  }
  return Array.from(totals.values(), ({ lastMonth, monthly_shift_ot, ...item }) => ({
    ...item,
    ...(window ? { swap_count: swaps.get(item.employee_id) ?? 0 } : {}),
    ...(operational && !window ? { monthly_shift_ot } : {}),
    q: item.basic_work + (item.shift_ot_minutes + item.task_ot_minutes) / 480,
  }));
}
