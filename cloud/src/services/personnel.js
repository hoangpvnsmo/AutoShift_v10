import { vietnamToday } from "./years.js";

const permissions = [
  "leader",
  "can_night",
  "can_morning",
  "can_afternoon",
  "admin_support",
  "admin_holiday_support",
];

export function parseNewPerson(year, data) {
  if (!data || typeof data !== "object") {
    throw new Error("Dữ liệu nhân sự không hợp lệ.");
  }

  const person = { ...data };

  if (!Number.isSafeInteger(person.employee_id) || person.employee_id < 1) {
    throw new Error("ID nhân sự không hợp lệ.");
  }

  for (const [key, max] of [
    ["name", 120],
    ["job_title", 120],
    ["email", 254],
  ]) {
    if (typeof person[key] !== "string" || person[key].length > max) {
      throw new Error(`Trường ${key} không hợp lệ.`);
    }

    person[key] = person[key].trim();
  }

  if (!person.name) {
    throw new Error("Cần nhập họ và tên.");
  }

  if (!["SHIFT", "ADMIN", "OTHER", "INACTIVE"].includes(person.role)) {
    throw new Error("Hình thức đi ca không hợp lệ.");
  }

  if (
    !/^\d{4}-(0[1-9]|1[0-2])-01$/.test(person.effective_from) ||
    !person.effective_from.startsWith(`${year}-`)
  ) {
    throw new Error("Ngày hiệu lực phải là đầu tháng trong năm đã chọn.");
  }

  const currentMonth = vietnamToday().slice(0, 7);

  if (
    person.role !== "INACTIVE" &&
    person.effective_from.slice(0, 7) < currentMonth
  ) {
    throw new Error("Không thay đổi quyền đi ca trong tháng đã qua.");
  }

  for (const key of [...permissions, "notify_all_swaps"]) {
    if (typeof person[key] !== "boolean") {
      throw new Error(`Trường ${key} phải là true hoặc false.`);
    }
  }

  if (person.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(person.email)) {
    throw new Error("Email không hợp lệ.");
  }

  if (person.notify_all_swaps && !person.email) {
    throw new Error("Cần nhập email để nhận thông báo.");
  }

  if (["OTHER", "INACTIVE"].includes(person.role)) {
    for (const key of permissions) {
      person[key] = false;
    }
  }

  if (person.role !== "ADMIN") {
    person.admin_support = false;
    person.admin_holiday_support = false;
  }

  return person;
}
export function parseProfile(data) {
  const allowed = [
    "name",
    "email",
    "job_title",
    "notify_all_swaps",
    "profile_revision",
  ];

  if (
    !data ||
    typeof data !== "object" ||
    Array.isArray(data) ||
    Object.keys(data).some((key) => !allowed.includes(key))
  ) {
    throw new Error("Dữ liệu hồ sơ không hợp lệ.");
  }

  const profile = { ...data };

  for (const [key, max] of [
    ["name", 120],
    ["job_title", 120],
    ["email", 254],
  ]) {
    if (typeof profile[key] !== "string" || profile[key].length > max) {
      throw new Error(`Trường ${key} không hợp lệ.`);
    }

    profile[key] = profile[key].trim();
  }

  if (!profile.name) {
    throw new Error("Cần nhập họ và tên.");
  }

  if (profile.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(profile.email)) {
    throw new Error("Email không hợp lệ.");
  }

  if (typeof profile.notify_all_swaps !== "boolean") {
    throw new Error("Trạng thái thông báo không hợp lệ.");
  }

  if (profile.notify_all_swaps && !profile.email) {
    throw new Error("Cần nhập email để nhận thông báo.");
  }

  if (
    !Number.isSafeInteger(profile.profile_revision) ||
    profile.profile_revision < 0 ||
    profile.profile_revision >= Number.MAX_SAFE_INTEGER
  ) {
    throw new Error("Phiên bản hồ sơ không hợp lệ.");
  }

  return profile;
}

// Omitted leaves the photo unchanged. Only explicit null removes it.
export function parsePhoto(value) {
  if (value === undefined || value === null) return value;
  const invalid = new Error("Ảnh phải là WebP 256 × 256, tối đa 100 KB.");
  if (typeof value !== "string" || value.length > 136536) throw invalid;
  let raw;
  try { raw = atob(value); } catch { throw invalid; }
  if (raw.length < 32 || raw.length > 102400 || !raw.startsWith("RIFF") ||
      raw.slice(8,12) !== "WEBP") throw invalid;
  const bytes = Uint8Array.from(raw, c => c.charCodeAt(0));
  const view = new DataView(bytes.buffer);
  if (view.getUint32(4,true) !== bytes.length - 8) throw invalid;

  // Chrome can prefix the VP8 frame with a color profile. Keep only the frame.
  let start = 12;
  if (raw.slice(12,16) === "VP8X" && raw.slice(30,34) === "ICCP") {
    if (bytes.length < 38 || view.getUint32(16,true) !== 10 || bytes[20] !== 32) throw invalid;
    const length = view.getUint32(34,true);
    start = 38 + length + (length & 1);
  }
  if (bytes.length < start + 20 || raw.slice(start,start+4) !== "VP8 " ||
      raw.slice(start+11,start+14) !== "\x9d\x01\x2a") throw invalid;
  const size = view.getUint32(start+4,true);
  if (size + (size & 1) !== bytes.length - start - 8 || (bytes[start+8] & 1) ||
      view.getUint16(start+14,true) !== 256 || view.getUint16(start+16,true) !== 256) throw invalid;
  if (start === 12) return bytes;
  view.setUint32(4,bytes.length - start + 4,true);
  return bytes.copyWithin(12,start).slice(0,bytes.length - start + 12);
}
