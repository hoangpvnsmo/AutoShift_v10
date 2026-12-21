import { setQuota, standardDays } from "./years.js";
import { check, fields, integer } from "./catalog.js";

const shifts = [1, 2, 3];
function minutes(time, offset) {
  check(
    typeof time === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(time) && integer(offset, -1, 1),
    "Giờ hoặc ngày của ca không hợp lệ.",
  );
  return offset * 1440 + Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
}

export function validateShifts(rows) {
  check(Array.isArray(rows) && rows.length === 3, "Cần khai báo cả ba ca.");
  let last = -Infinity,
    first;
  for (const row of rows) {
    fields(row, ["hours", "min_staff", "exact_staff", "min_leaders", "partners"]);
    const { hours: h, min_staff: min, exact_staff: exact, min_leaders: leaders, partners } = row;
    fields(h, ["start", "end", "start_day_offset", "end_day_offset"]);
    const start = minutes(h.start, h.start_day_offset),
      end = minutes(h.end, h.end_day_offset);
    first ??= start;
    check(
      start >= last && end > start && end <= first + 1440 && start < 1440 && end > 0,
      "Các ca phải theo thứ tự 1, 2, 3, không chồng giờ kể cả qua đêm. Kiểm tra ngày bắt đầu và kết thúc.",
    );
    last = end;
    check(
      integer(min, 1, 100) &&
        (exact === null || integer(exact, min, 100)) &&
        integer(leaders, 0, exact ?? min) &&
        integer(partners, 1, exact ?? min),
      "Định biên không hợp lệ. Số chính xác phải ≥ tối thiểu. Phụ trách và gối ca không vượt số người.",
    );
  }
}

export function monthRows(ctx, month) {
  const cfg = ctx.months[month];
  // A holiday or reinforcement on day one is not the template for the rest of the month.
  const days = Object.keys(ctx.demands).filter((day) => day.startsWith(month));
  return shifts.map((i) => {
    const counts = new Map();
    let d = {},
      best = 0;
    for (const day of days) {
      const row = ctx.demands[day][i];
      if (!row) continue;
      const key = JSON.stringify([row.min_staff, row.exact_staff, row.min_leaders, row.partners ?? 1]);
      const n = (counts.get(key) ?? 0) + 1;
      counts.set(key, n);
      if (n > best) {
        best = n;
        d = row;
      }
    }
    return {
      hours: cfg.rules.shift_hours?.[i] ?? { start: "", end: "", start_day_offset: 0, end_day_offset: 0 },
      min_staff: d.min_staff ?? null,
      exact_staff: d.exact_staff ?? null,
      min_leaders: d.min_leaders ?? null,
      partners: d.partners ?? 1,
    };
  });
}

export function configureMonth(ctx, month, rows, quota, replace = false) {
  const cfg = ctx.months[month],
    rules = cfg.rules;
  const before = monthRows(ctx, month);
  rules.forbidden_transitions ??= [[3, 1]];
  rules.admin_holiday_work ??= false;
  rules.shift_hours = Object.fromEntries(shifts.map((i) => [i, rows[i - 1].hours]));
  cfg.profile_revision = (cfg.profile_revision ?? 0) + 1;
  cfg.quota_override = quota;
  setQuota(ctx, month, quota ?? standardDays(ctx, month));
  for (const day of ctx.days) {
    if (!day.startsWith(month)) continue;
    for (const i of shifts) {
      const { hours, ...values } = rows[i - 1];
      const old = ctx.demands[day][i];
      const special =
        old &&
        (["min_staff", "exact_staff", "min_leaders"].some((k) => old[k] !== before[i - 1][k]) ||
          (old.partners ?? 1) !== before[i - 1].partners);
      if (special && !replace) {
        check(
          Object.keys(values).every((k) => values[k] === before[i - 1][k]),
          month + " có định biên riêng theo ngày. Cần xác nhận thay thế.",
        );
        continue;
      }
      ctx.demands[day][i] = { day, shift: i, ...values };
    }
  }
}

export function historyDates(ctx) {
  const depth = Math.max(
    3,
    ...Object.values({ ...ctx.months, ...ctx.boundary_months }).flatMap((c) => [
      c?.rules.max_consecutive_shift_days ?? 0,
      c?.rules.max_consecutive_nights ?? 0,
    ]),
  );
  return Array.from({ length: depth }, (_, i) =>
    new Date(Date.parse(ctx.start) - (depth - i) * 86400000).toISOString().slice(0, 10),
  );
}

export const historyCodes = ["1", "2", "3", "OFF", "T", "CT", "DT", "LD", "BKD"];

export function setHistory(ctx, history) {
  const dates = historyDates(ctx);
  fields(history, dates);
  const staff = Object.fromEntries(
    Object.entries(ctx.staff[ctx.start]).filter(([, p]) => p.role !== "INACTIVE"),
  );
  check(Object.keys(staff).length, "Cần nhân sự có hiệu lực ngày 01/01.");
  for (const d of dates) {
    fields(history[d], Object.keys(staff));
    check(
      Object.values(history[d]).every((c) => historyCodes.includes(c)),
      "Thiếu hoặc sai mã ca cuối năm trước.",
    );
    ctx.boundary_staff[d] = staff;
    ctx.boundary[d] = history[d];
    ctx.boundary_sources[d] = "MANUAL";
  }
  const prev = dates[0].slice(0, 7);
  ctx.boundary_months[prev] = { ...ctx.months[ctx.start.slice(0, 7)], month: prev };
}

export function checkAnnualInputs(ctx) {
  check(Object.keys(ctx.employees).length, "Chưa có nhân sự tham gia xếp lịch.");
  const missing = Object.entries(ctx.months)
    .filter(([, c]) => !c.rules.shift_hours || c.standard_work == null)
    .map(([m]) => m.slice(-2));
  check(
    !missing.length,
    "Vào Cấu hình → Cấu hình ca trực. Thiếu giờ ca hoặc công chuẩn tháng " + missing.join(", ") + ".",
  );
  const dates = historyDates(ctx);
  for (const day of dates) {
    check(
      ctx.boundary_sources[day] &&
        ctx.boundary_sources[day] !== "MISSING" &&
        Object.keys(ctx.boundary[day] ?? {}).length &&
        ctx.boundary_months[day.slice(0, 7)]?.rules.shift_hours,
      "Cần nhập lịch cuối năm trước trong Cấu hình ca trực, thiếu ngày " + day + ".",
    );
  }
  const last = ctx.boundary[dates.at(-1)];
  check(
    Object.values(last).filter((c) => ["1", "2", "3"].includes(c)).length >= 3,
    "Ngày 31/12 cần ít nhất ba người đi ca để gối ba ca ngày 01/01.",
  );
}
