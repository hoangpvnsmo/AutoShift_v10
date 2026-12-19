import { isValidYear } from "./years.js";

export function parseNewAccount(data) {
  const allowed = [
    "username",
    "name",
    "access_email",
    "role",
    "year",
    "employee_id",
  ];

  if (
    !data ||
    typeof data !== "object" ||
    Array.isArray(data) ||
    Object.keys(data).some((k) => !allowed.includes(k))
  ) {
    throw new Error("Dữ liệu tài khoản không hợp lệ.");
  }

  const account = { username: crypto.randomUUID(), ...data };

  for (const key of ["username", "name", "access_email"]) {
    if (typeof account[key] !== "string") {
      throw new Error(`Trường ${key} không hợp lệ.`);
    }

    account[key] = account[key].trim();
  }

  account.username = account.username.toLowerCase();
  account.access_email = account.access_email.toLowerCase();

  if (!/^[a-z0-9_.-]{1,64}$/.test(account.username)) {
    throw new Error("Tên tài khoản không hợp lệ.");
  }

  if (!account.name || account.name.length > 120) {
    throw new Error("Họ tên không hợp lệ.");
  }

  if (
    account.access_email.length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(account.access_email)
  ) {
    throw new Error("Email đăng nhập không hợp lệ.");
  }

  if (!["admin", "employee", "viewer"].includes(account.role)) {
    throw new Error("Quyền tài khoản không hợp lệ.");
  }

  if (!isValidYear(account.year)) {
    throw new Error("Năm không hợp lệ.");
  }

  if (
    account.employee_id !== null &&
    (!Number.isSafeInteger(account.employee_id) || account.employee_id < 1)
  ) {
    throw new Error("ID nhân sự không hợp lệ.");
  }

  if (account.role === "employee" && account.employee_id === null) {
    throw new Error("Cần liên kết ID nhân sự.");
  }

  return account;
}
export function parseAccountEdit(data) {
  if (
    !data ||
    typeof data !== "object" ||
    Array.isArray(data) ||
    Object.keys(data).some(
      (k) => !["name", "access_email", "active", "role", "expected"].includes(k),
    )
  ) {
    throw new Error("Dữ liệu tài khoản không hợp lệ.");
  }

  if (
    typeof data.name !== "string" ||
    !data.name.trim() ||
    data.name.length > 120
  ) {
    throw new Error("Họ tên không hợp lệ.");
  }

  if (
    typeof data.access_email !== "string" ||
    data.access_email.length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.access_email.trim())
  ) {
    throw new Error("Email Zero Trust không hợp lệ.");
  }

  if (![0, 1].includes(data.active)) {
    throw new Error("Trạng thái tài khoản không hợp lệ.");
  }

  if (data.role !== undefined && !["admin", "viewer"].includes(data.role)) {
    throw new Error("Quyền tài khoản không hợp lệ.");
  }

  const old = data.expected;

  if (
    !old ||
    typeof old.name !== "string" ||
    typeof old.access_email !== "string" ||
    ![0, 1].includes(old.active) ||
    (data.role !== undefined && !["admin", "viewer"].includes(old.role))
  ) {
    throw new Error("Vui lòng tải lại danh sách tài khoản.");
  }

  return {
    name: data.name.trim(),
    access_email: data.access_email.trim().toLowerCase(),
    active: data.active,
    ...(data.role !== undefined ? { role: data.role } : {}),
    expected: old,
  };
}

// The server owns the link. Never take a personnel ID or name from this subform.
export function linkedAccount(data, year, employee_id, name, actor) {
  if (data == null) return null;
  const { access_email, role, active, expected } = data;
  if (Object.keys(data).some(k => !["access_email", "role", "active", "expected"].includes(k))) {
    throw new Error("Thông tin liên kết không hợp lệ.");
  }
  const account = parseNewAccount({ year, employee_id, name, access_email, role });
  if (!expected) {
    if (active !== 1) throw new Error("Tài khoản mới phải hoạt động.");
    return account;
  }
  if (!Number.isSafeInteger(expected.id) || !["admin", "employee", "viewer"].includes(expected.role))
    throw new Error("Vui lòng tải lại tài khoản.");
  const edit = parseAccountEdit({ name, access_email, active, expected });
  if (expected.id === actor.id && (role !== "admin" || !active || edit.access_email !== expected.access_email))
    throw new Error("Không thể tự đổi quyền, email đăng nhập hoặc khóa chính mình.");
  return { ...edit, year, employee_id, role };
}
