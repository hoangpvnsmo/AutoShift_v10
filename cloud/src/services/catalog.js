import { setQuota, standardDays } from "./years.js";
import config from "./config-v8.json" with { type: "json" };

export class CatalogError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}
export function check(condition, message = "Dữ liệu không hợp lệ.", status = 400) {
  if (!condition) throw new CatalogError(message, status);
}
export function fields(value, keys) {
  check(
    value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      Object.keys(value).length === keys.length &&
      keys.every((k) => Object.hasOwn(value, k)),
  );
}
export function integer(n, min, max) {
  return Number.isSafeInteger(n) && n >= min && n <= max;
}
export function workflowConfig(key, payload) {
  check(Object.hasOwn(config.workflows, key), "Chức năng không được hỗ trợ.");
  const { limits, available } = config.workflows[key];
  fields(payload, ["order", "parameters"]);
  fields(payload.parameters, Object.keys(limits));
  for (const [name, range] of Object.entries(limits)) {
    const v = payload.parameters[name];
    check(
      range === null
        ? typeof v === "boolean"
        : Number.isFinite(v) &&
            v >= range[0] &&
            v <= range[1] &&
            (!["workers", "extra_changes", "monthly_shift_relief"].includes(name) || Number.isInteger(v)),
      "Thông số không hợp lệ: " + name,
    );
  }
  const order = payload.order;
  check(
    Array.isArray(order) &&
      order.length > 0 &&
      new Set(order).size === order.length &&
      order.every((id) => available.some((g) => g.id === id)),
    "Danh sách mục tiêu không hợp lệ.",
  );
  return payload;
}
export function readConfigs(rows) {
  const saved = new Map(rows.map((r) => [r.workflow, JSON.parse(r.payload_json)]));
  const workflows = {};
  for (const [key, definition] of Object.entries(config.workflows)) {
    const entry = saved.get(key);
    const { parameters, order } = definition.defaults;
    // Preserve the remaining order of older V8 configurations without rewriting D1.
    const selected = entry?.order?.filter((id) => id !== "ANNOUNCED_KEEP" && id !== "PREFERENCES");
    workflows[key] = {
      ...definition,
      ...workflowConfig(key, {
        parameters: { ...parameters, ...entry?.parameters },
        order: selected?.length ? selected : order,
      }),
    };
  }
  return { workflows, labels: config.labels };
}

export function calendarData(ctx, payload) {
  fields(payload, ["holidays", "core_days", "rules", "generation"]);
  const { holidays, core_days, rules } = payload;
  check(
    Array.isArray(holidays) &&
      holidays.length <= 366 &&
      Array.isArray(core_days) &&
      core_days.length <= 366,
  );
  const dates = {};
  for (const item of holidays) {
    fields(item, ["day", "name"]);
    check(
      ctx.days.includes(item.day) &&
        typeof item.name === "string" &&
        item.name.trim() &&
        item.name.length <= 120,
      "Ngày lễ phải thuộc năm đã chọn và có tên.",
    );
    check(!Object.hasOwn(dates, item.day), "Ngày lễ bị trùng.");
    dates[item.day] = item.name.trim();
  }
  check(
    core_days.every((day) => typeof day === "string" && Object.hasOwn(dates, day)),
    "Ngày lõi phải là ngày lễ đã khai báo.",
  );
  fields(rules, ["max_consecutive_nights", "max_consecutive_shift_days", "min_rest_hours"]);
  check(
    integer(rules.max_consecutive_nights, 1, 31) && integer(rules.max_consecutive_shift_days, 1, 31),
    "Giới hạn chuỗi ca phải là số nguyên 1–31.",
  );
  check(
    Number.isFinite(rules.min_rest_hours) && rules.min_rest_hours >= 8 && rules.min_rest_hours <= 24,
    "Nghỉ giữa ca cần từ 8 đến 24 giờ.",
  );
  const next = structuredClone(ctx);
  next.holidays = dates;
  for (const [key,month] of Object.entries(next.months)) {
    Object.assign(month.rules, rules);
    if (month.quota_override === null) setQuota(next,key,standardDays(next,key));
  }
  return { ctx: next, core: [...new Set(core_days)].sort() };
}

export const defaults = {
  staffing: "block",
  leader: "block",
  overlap: "block",
  rest_3_1: "block",
  leaders: null,
  partners: 1,
  headcount: null,
};
export function policyData(item) {
  fields(item, ["revision", "confirm_swaps", "official", "proposed"]);
  check(typeof item.confirm_swaps === "boolean" && Number.isSafeInteger(item.revision));
  for (const r of [item.official, item.proposed]) {
    fields(r, Object.keys(defaults));
    check(
      [r.staffing, r.leader, r.overlap, r.rest_3_1].every((mode) =>
        ["block", "warn", "off"].includes(mode),
      ) &&
        integer(r.partners, 1, 100) &&
        (r.leaders === null || integer(r.leaders, 0, 100)) &&
        (r.headcount === null || integer(r.headcount, 1, 100)),
      "Quy tắc vận hành không hợp lệ.",
    );
  }
  check(
    ["headcount", "leaders", "partners"].every((k) => item.proposed[k] === item.official[k]),
    "Hai lịch phải dùng chung định biên. Vui lòng tải lại trang.",
  );
  return { ...item, revision: item.revision + 1 };
}
