import { duties } from "./operations.js";
import { check } from "./catalog.js";

const shiftMinutes = { 1: 45, 2: 30, 3: 30 };
const codes = ["1", "2", "3", "BKD", "CT", "DT", "P", "OFF", "T"];

export function annualTotals({ ctx, names, staff, schedule, row }, today) {
  if (row.current_revision_id === null) return [];
  const invalid = "Lịch không khớp với dữ liệu nhân sự của năm.";
  check(Object.keys(schedule).length === ctx.days.length, invalid, 409);
  const totals = new Map();
  const extra = new Map();
  for (const task of ctx.overtime_entries) {
    if (task.status !== "CONFIRMED") continue;
    const key = task.day.slice(0, 7) + "/" + task.employee_id;
    extra.set(key, (extra.get(key) ?? 0) + task.minutes);
  }
  for (const day of ctx.days) {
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
          (codes.includes(code) || (role === "OTHER" && code === "1,3")) &&
          !(role === "SHIFT" && code === "T"),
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
          task_ot_minutes: 0,
          quota_complete: true,
          counts: Object.fromEntries(codes.map((c) => [c, 0])),
          lastMonth: null,
        });
      const item = totals.get(id);
      if (item.lastMonth !== month) {
        const quota = role === "OTHER"
          ? ctx.months[month]?.standard_work
          : ctx.standard_work[month]?.[id];
        if (quota == null) item.quota_complete = false;
        else item.standard_work += quota;
        if (role !== "OTHER") item.task_ot_minutes += extra.get(month + "/" + id) ?? 0;
        item.lastMonth = month;
      }
      // Operational doubles count both duties without extending the solver domain.
      for (const part of duties[code] ?? [code]) {
        item.counts[part]++;
        if (Object.hasOwn(shiftMinutes, part)) {
          if (role === "SHIFT") item.shift_ot_minutes += shiftMinutes[part];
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
  return Array.from(totals.values(), ({ lastMonth, ...item }) => ({
    ...item,
    q: item.basic_work + (item.shift_ot_minutes + item.task_ot_minutes) / 480,
  }));
}
