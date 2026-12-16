import { isValidYear } from "./years.js";

const permissions = [
  "leader",
  "can_night",
  "can_morning",
  "can_afternoon",
  "admin_support",
  "admin_holiday_support",
];

// Validate scheduling changes
export function parseStaffingChange(year, data, now = new Date()) {
  const allowed = ["effective_from", "role", ...permissions];

  if (
    !isValidYear(year) ||
    !data ||
    typeof data !== "object" ||
    Array.isArray(data) ||
    Object.keys(data).some((k) => !allowed.includes(k))
  ) {
    throw new Error("Dữ liệu thay đổi không hợp lệ.");
  }

  const change = { ...data };

  if (
    typeof change.effective_from !== "string" ||
    !/^\d{4}-(0[1-9]|1[0-2])-01$/.test(change.effective_from) ||
    !change.effective_from.startsWith(`${year}-`)
  ) {
    throw new Error("Ngày hiệu lực phải là đầu tháng.");
  }

  const currentMonth = new Date(now.getTime() + 7 * 3600000)
    .toISOString()
    .slice(0, 7);

  if (change.effective_from.slice(0, 7) < currentMonth) {
    throw new Error("Không thay đổi quyền đi ca trong tháng đã qua.");
  }

  if (!["SHIFT", "ADMIN", "OTHER", "INACTIVE"].includes(change.role)) {
    throw new Error("Hình thức đi ca không hợp lệ.");
  }

  for (const key of permissions) {
    if (typeof change[key] !== "boolean") {
      throw new Error(`Trường ${key} không hợp lệ.`);
    }
  }

  if (["OTHER", "INACTIVE"].includes(change.role)) {
    for (const key of permissions) {
      change[key] = false;
    }
  }

  if (change.role !== "ADMIN") {
    change.admin_support = false;
    change.admin_holiday_support = false;
  }

  return change;
}

// Apply a validated change to an existing employee
export function applyExistingStaffingChange(context, id, change) {
  if (
    !Number.isSafeInteger(id) ||
    id < 1 ||
    !Object.hasOwn(context.employees, id)
  ) {
    throw new Error("Nhân sự chưa tham gia Context.");
  }

  if (!context.days.includes(change.effective_from)) {
    throw new Error("Ngày hiệu lực không thuộc năm.");
  }

  const next = structuredClone(context);

  const patch = {
    role: change.role,
  };

  for (const key of permissions) {
    patch[key] = change[key];
  }

  let changedDays = 0;
  let quotaChanged = false;
  // A SHIFT employee has no daily rows before their first effective date.
  const firstDay = next.days.find((day) => next.staff[day]?.[id]);
  const startsLater =
    firstDay && firstDay > change.effective_from &&
    next.staff[firstDay][id].starts_on === firstDay;

  for (const day of next.days) {
    if (day < change.effective_from) {
      continue;
    }

    const old = next.staff[day]?.[id];

    if (!old && !(startsLater && day < firstDay && next.staff[day])) {
      throw new Error(`Thiếu dữ liệu nhân sự #${id} tại ${day}.`);
    }

    const updated = {
      ...(old ?? {
        employee_id: id,
        starts_on: change.effective_from,
        ends_before: null,
      }),
      ...patch,
    };

    if (!old || Object.keys(patch).some((key) => old[key] !== updated[key])) {
      next.staff[day][id] = updated;
      changedDays++;
    }

    // Preserve existing monthly work quota
    if (updated.role !== "INACTIVE") {
      const month = day.slice(0, 7);

      const quota = next.standard_work[month];
      const config = next.months[month];

      if (!quota || !config) {
        throw new Error("Thiếu cấu hình tháng.");
      }

      if (!Object.hasOwn(quota, id)) {
        quota[id] = config.standard_work;
        quotaChanged = true;
      }
    }
  }

  return {
    context: next,
    changedDays,
    changed: changedDays > 0 || quotaChanged,
  };
}
export function planStaffingEdit(context, id, change, hasAnnual) {
  // Only personal information was edited
  if (change === null) {
    return {
      schedule: "unchanged",
      context,
      change: null,
    };
  }

  const old = context.staff[change.effective_from]?.[id];

  // Compare permissions at the effective date
  if (
    old &&
    ["role", ...permissions].every((key) => (old[key] ?? false) === change[key])
  ) {
    return {
      schedule: "unchanged",
      context,
      change: null,
    };
  }

  const result = applyExistingStaffingChange(context, id, change);

  if (!result.changed) {
    return {
      schedule: "unchanged",
      context,
      change: null,
    };
  }

  // Annual already exists: wait for Replan
  if (hasAnnual) {
    return {
      schedule: "pending",
      context,
      change: {
        employee_id: id,
        ...change,
      },
    };
  }

  // No Annual: update scheduling context
  return {
    schedule: "applied",
    context: result.context,
    change: {
      employee_id: id,
      ...change,
    },
  };
}
export function planStandaloneStaffingEdit(
  context,
  id,
  name,
  change,
  hasAnnual,
) {
  if (Object.hasOwn(context.employees, id)) {
    throw new Error("Nhân sự đã tham gia Context.");
  }

  if (change.role === "INACTIVE") {
    return {
      schedule: "unchanged",
      context,
      change: null,
    };
  }

  const next = structuredClone(context);

  next.employees[id] = name;

  for (const day of next.days) {
    if (Object.hasOwn(next.staff[day], id)) {
      throw new Error("ID nhân sự đã tồn tại.");
    }

    if (day < change.effective_from && change.role !== "ADMIN") {
      continue;
    }

    next.staff[day][id] = {
      employee_id: id,
      role: "INACTIVE",
      leader: false,
      can_night: false,
      can_morning: false,
      can_afternoon: false,
      admin_support: false,
      admin_holiday_support: false,
      starts_on: change.effective_from,
      ends_before: null,
    };
  }

  const result = applyExistingStaffingChange(next, id, change);

  return {
    schedule: hasAnnual ? "pending" : "applied",
    context: hasAnnual ? context : result.context,
    change: {
      employee_id: id,
      name,
      ...change,
    },
  };
}
