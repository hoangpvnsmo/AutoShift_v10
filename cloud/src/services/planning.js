import { check, integer } from "./catalog.js";
import { isValidYear, vietnamToday } from "./years.js";

export const workflows = [
  "annual",
  "year_balance",
  "replan",
  "repair",
  "tet_repair",
];
export const isRepair = (w) => w === "repair" || w === "tet_repair";
const keys = [
  "workflow",
  "year",
  "month",
  "start_month",
  "effective_from",
  "staff_per_shift",
  "simulation_as_of",
];

export function jobOptions(body, row, core, now = Date.now()) {
  check(body && Object.keys(body).every((k) => keys.includes(k)));
  const {
    workflow: w,
    year,
    month,
    start_month,
    effective_from,
    staff_per_shift,
    simulation_as_of,
  } = body;
  check(
    workflows.includes(w) && isValidYear(year) && row.year === year,
    "Chức năng hoặc năm không hợp lệ.",
  );
  const today = vietnamToday(now);
  const options = { as_of: new Date(now).toISOString() };
  if (w !== "annual")
    check(
      row.current_revision_id,
      "Cần có kế hoạch năm trước khi chạy chức năng này.",
    );
  if (isRepair(w)) {
    check(
      typeof month === "string" &&
        /^\d{4}-(0[1-9]|1[0-2])$/.test(month) &&
        month.startsWith(year + "-"),
      "Chọn tháng cần Repair.",
    );
    if (w === "tet_repair") {
      options.core_days = core.filter((d) => d.startsWith(month + "-"));
      check(
        options.core_days.length,
        "Chưa chọn ngày lõi lễ cho tháng này trong Cấu hình.",
      );
    }
  } else check(month == null, "Tác vụ năm không nhận tháng Repair.");
  if (w === "year_balance") {
    check(integer(start_month, 2, 12), "Balance cần tháng bắt đầu từ 2–12.");
    check(
      year + "-" + String(start_month).padStart(2, "0") + "-01" >= today,
      "Balance chỉ mở từ một đầu tháng chưa qua.",
    );
    options.start_month = start_month;
  }
  if (w === "replan") {
    check(
      typeof effective_from === "string" &&
        /^\d{4}-(0[1-9]|1[0-2])-01$/.test(effective_from) &&
        effective_from.startsWith(year + "-") &&
        effective_from >= today,
      "Replan cần ngày đầu tháng chưa qua trong năm đã chọn.",
    );
    options.effective_from = effective_from;
  }
  if (staff_per_shift != null) {
    check(
      w === "replan" &&
        Number.isSafeInteger(staff_per_shift) &&
        staff_per_shift > 0,
      "Định biên Replan không hợp lệ.",
    );
    options.staff_per_shift = staff_per_shift;
  }
  if (simulation_as_of != null) {
    check(
      row.demo &&
        typeof simulation_as_of === "string" &&
        /(Z|[+-]\d\d:\d\d)$/.test(simulation_as_of) &&
        Number.isFinite(Date.parse(simulation_as_of)),
      "Chỉ dữ liệu mẫu được dùng thời điểm mô phỏng có múi giờ.",
    );
    options.as_of = simulation_as_of;
  }
  return options;
}

export function assertSchedule(ctx, schedule) {
  const fixedT = new Set((ctx.requests ?? [])
    .filter(r => r.code === "T" && ["FIXED","LOCK"].includes(r.kind) && ["APPROVED","APPLIED"].includes(r.status))
    .map(r => r.day + ":" + r.employee_id));
  check(
    schedule && Object.keys(schedule).length === ctx.days.length,
    "Kết quả thiếu ngày.",
  );
  for (const d of ctx.days) {
    const row = schedule[d],
      staff = ctx.staff[d];
    check(
      row &&
        staff &&
        Object.keys(row).length ===
          Object.values(staff).filter((p) => p.role !== "INACTIVE").length,
      "Kết quả sai số nhân sự.",
    );
    for (const [id, code] of Object.entries(row)) {
      const role = staff[id]?.role;
      check(
        ["SHIFT", "ADMIN"].includes(role) &&
          (["1", "2", "3", "OFF", "CT", "DT", "BKD"].includes(code) ||
            (code === "T" && (role === "ADMIN" || fixedT.has(d + ":" + id)))),
        "Mã ca hoặc nhân sự không hợp lệ.",
      );
    }
  }
}
