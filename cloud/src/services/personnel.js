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

  const currentMonth = new Date(Date.now() + 7 * 3600000)
    .toISOString()
    .slice(0, 7);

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
