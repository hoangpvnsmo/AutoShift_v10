import { findActiveUser } from "../auth/users.js";
import { isValidYear } from "../services/years.js";
import { createDraftYear } from "../repositories/context.js";
import {
  readPersonnel,
  createDraftPersonnel,
  updatePersonnelProfile,
} from "../repositories/personnel.js";
import { parseNewPerson, parseProfile, parsePhoto } from "../services/personnel.js";
import {
  savePersonnelEdit,
  cancelPendingChange,
} from "../repositories/personnel-edit.js";
import { parseStaffingChange } from "../services/staffing.js";
import {
  linkedAccount,
  parseNewAccount,
  parseAccountEdit,
} from "../services/accounts.js";
import { createAccount, updateAccount } from "../repositories/accounts.js";

export async function personnelRoute(request, env, identity, writeUser, json) {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;

  // Create new year
  if (method === "POST" && path === "/api/years") {
    if (writeUser?.role !== "admin") {
      return json({ detail: "Chỉ quản trị viên được tạo năm." }, 403);
    }

    let payload;
    try {
      payload = await request.json();
    } catch {
      return json({ detail: "Dữ liệu JSON không hợp lệ." }, 400);
    }

    if (!isValidYear(payload?.year) || Object.keys(payload).length !== 1) {
      return json({ detail: "Năm phải là số nguyên từ 2000 đến 2100." }, 400);
    }

    try {
      const result = await createDraftYear(env.DB, payload.year, writeUser);
      return json({ ok: true, ...result, input_status: "draft" }, 201);
    } catch (error) {
      const msg = String(error.message);
      if (msg.includes("stale_personnel_edit"))
        return json({ detail: "Nhân sự năm trước đã thay đổi. Hãy tạo lại năm." }, 409);
      if (msg.includes("UNIQUE constraint failed: years.year"))
        return json({ detail: "Năm đã tồn tại." }, 409);
      throw error;
    }
  }

  const photoMatch = path.match(/^\/api\/employees\/([1-9]\d*)\/photo$/);
  if (method === "GET" && photoMatch) {
    const user = await findActiveUser(env.DB, identity.email);
    if (user?.role !== "admin") return json({ detail: "Không có quyền xem ảnh nhân sự." }, 403);
    const id = Number(photoMatch[1]);
    if (!Number.isSafeInteger(id)) return json({ detail: "ID không hợp lệ." }, 400);
    const bytes = await env.DB.prepare("SELECT photo FROM employees WHERE employee_id=?")
      .bind(id).first("photo");
    return new Response(bytes ? new Uint8Array(bytes) : null, {
      status: bytes ? 200 : 404,
      headers: {
        "Content-Type": "image/webp",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "Cross-Origin-Resource-Policy": "same-origin",
      },
    });
  }

  // Read or create personnel
  const personnelMatch = path.match(/^\/api\/years\/(\d{4})\/personnel$/);
  if (method === "GET" && personnelMatch) {
    const user = await findActiveUser(env.DB, identity.email);
    if (!user) {
      return json({ detail: "Tài khoản chưa được cấp quyền." }, 403);
    }

    const year = Number(personnelMatch[1]);
    const month = url.searchParams.get("month") ?? `${year}-01`;
    if (
      !isValidYear(year) ||
      !/^\d{4}-(0[1-9]|1[0-2])$/.test(month) ||
      !month.startsWith(`${year}-`)
    ) {
      return json({ detail: "Tháng không thuộc năm đã chọn." }, 400);
    }

    const data = await readPersonnel(env.DB, year, month, user);
    if (!data) {
      return json({ detail: "Năm chưa được khởi tạo." }, 404);
    }
    return json(data);
  }

  if (method === "POST" && personnelMatch) {
    if (writeUser?.role !== "admin") {
      return json({ detail: "Chỉ quản trị viên được thêm nhân sự." }, 403);
    }

    const year = Number(personnelMatch[1]);
    if (!isValidYear(year)) {
      return json({ detail: "Năm không hợp lệ." }, 400);
    }

    let person;
    try {
      const { account, photo, ...fields } = await request.json();
      person = parseNewPerson(year, fields);
      person.photo = parsePhoto(photo);
      if (account?.expected)
        throw new Error("Không thể gắn tài khoản cũ khi thêm nhân sự.");
      person.account = linkedAccount(
        account,
        year,
        person.employee_id,
        person.name,
        writeUser,
      );
    } catch (error) {
      return json({ detail: error.message }, 400);
    }

    const result = await createDraftPersonnel(env.DB, year, person, writeUser);
    const errors = {
      missing: [404, "Năm chưa được khởi tạo."],
      locked: [409, "Năm đã được cấu hình hoặc lập lịch."],
      duplicate: [409, "ID nhân sự đã tồn tại."],
      conflict: [409, "Dữ liệu đã thay đổi. Vui lòng tải lại trang."],
    };

    if (result.status !== "ok") {
      const [status, detail] = errors[result.status];
      return json({ detail: result.detail ?? detail }, status);
    }

    return json(
      {
        ok: true,
        profile: result.profile,
        schedule: result.schedule,
        generation: result.generation,
      },
      201,
    );
  }

  // Update personnel profile
  const profileMatch = path.match(
    /^\/api\/years\/(\d{4})\/personnel\/(\d+)\/profile$/,
  );
  if (method === "PATCH" && profileMatch) {
    if (writeUser?.role !== "admin") {
      return json({ detail: "Chỉ quản trị viên được sửa hồ sơ." }, 403);
    }

    const year = Number(profileMatch[1]);
    const id = Number(profileMatch[2]);
    if (!isValidYear(year) || !Number.isSafeInteger(id) || id < 1) {
      return json({ detail: "Năm hoặc ID nhân sự không hợp lệ." }, 400);
    }

    let profile;
    try {
      profile = parseProfile(await request.json());
    } catch (error) {
      return json({ detail: error.message }, 400);
    }

    const result = await updatePersonnelProfile(
      env.DB,
      year,
      id,
      profile,
      writeUser,
    );
    if (result.status === "missing") {
      return json({ detail: "Không tìm thấy hồ sơ nhân sự." }, 404);
    }
    if (result.status === "conflict") {
      return json(
        { detail: "Hồ sơ đã được thay đổi. Vui lòng tải lại trang." },
        409,
      );
    }
    return json({ ok: true, ...result });
  }

  // Combined personnel edit
  const editPersonMatch = path.match(/^\/api\/years\/(\d{4})\/personnel\/(\d+)$/);
  if (method === "PATCH" && editPersonMatch) {
    if (writeUser?.role !== "admin") {
      return json({ detail: "Chỉ quản trị viên được sửa nhân sự." }, 403);
    }

    const year = Number(editPersonMatch[1]);
    const id = Number(editPersonMatch[2]);
    if (!isValidYear(year) || !Number.isSafeInteger(id) || id < 1) {
      return json({ detail: "Năm hoặc ID không hợp lệ." }, 400);
    }

    let profile, staffing, account, generation;
    try {
      const payload = await request.json();
      profile = parseProfile(payload.profile);
      profile.photo = parsePhoto(payload.photo);
      account = linkedAccount(payload.account, year, id, profile.name, writeUser);
      generation = payload.generation;
      if (!Number.isSafeInteger(generation) || generation < 0) {
        throw new Error("Generation không hợp lệ.");
      }
      staffing =
        payload.staffing === null
          ? null
          : parseStaffingChange(year, payload.staffing);
    } catch (error) {
      return json({ detail: error.message }, 400);
    }

    const result = await savePersonnelEdit(
      env.DB,
      year,
      id,
      profile,
      staffing,
      generation,
      writeUser,
      account,
    );
    if (result.status === "missing") {
      return json({ detail: "Không tìm thấy nhân sự." }, 404);
    }
    if (result.status === "conflict") {
      return json(
        { detail: result.detail ?? "Dữ liệu đã thay đổi. Vui lòng tải lại trang." },
        409,
      );
    }
    if (result.status === "unsupported") {
      return json(
        { detail: "Chức năng chuyển nhân sự độc lập sang đi ca chưa được hỗ trợ." },
        409,
      );
    }
    if (result.status === "invalid") {
      return json({ detail: result.detail }, 400);
    }
    return json({ ok: true, ...result });
  }

  // Cancel pending personnel change
  const cancelChangeMatch = path.match(/^\/api\/personnel-changes\/(\d+)$/);
  if (method === "DELETE" && cancelChangeMatch) {
    if (writeUser?.role !== "admin") {
      return json({ detail: "Chỉ quản trị viên được hủy thay đổi." }, 403);
    }

    const id = Number(cancelChangeMatch[1]);
    if (!Number.isSafeInteger(id) || id < 1) {
      return json({ detail: "ID thay đổi không hợp lệ." }, 400);
    }

    const result = await cancelPendingChange(env.DB, id, writeUser);
    if (result.status === "missing") {
      return json({ detail: "Không tìm thấy thay đổi đang chờ Replan." }, 404);
    }
    return json({ ok: true });
  }

  // Create application account
  if (method === "POST" && path === "/api/accounts") {
    if (writeUser?.role !== "admin") {
      return json({ detail: "Chỉ quản trị viên được tạo tài khoản." }, 403);
    }

    let account;
    try {
      const body = await request.json();
      if (body.employee_id != null || "username" in body)
        throw new Error("Hãy cấp tài khoản nhân viên trong hồ sơ nhân sự.");
      account = parseNewAccount({ ...body, employee_id: null });
    } catch (error) {
      return json({ detail: error.message }, 400);
    }

    const result = await createAccount(env.DB, account, writeUser);
    if (result.status === "conflict") {
      return json({ detail: result.detail }, 409);
    }
    return json({ ok: true, account: result.account }, 201);
  }

  // Update application account
  const accountMatch = path.match(/^\/api\/accounts\/(\d+)$/);
  if (method === "PATCH" && accountMatch) {
    if (writeUser?.role !== "admin") {
      return json({ detail: "Chỉ quản trị viên được sửa tài khoản." }, 403);
    }

    const id = Number(accountMatch[1]);
    if (!Number.isSafeInteger(id) || id < 1) {
      return json({ detail: "ID tài khoản không hợp lệ." }, 400);
    }

    let account;
    try {
      account = parseAccountEdit(await request.json());
    } catch (error) {
      return json({ detail: error.message }, 400);
    }

    const result = await updateAccount(env.DB, id, account, writeUser, true);
    if (result.status === "forbidden") {
      return json({ detail: result.detail }, 403);
    }
    if (result.status === "conflict") {
      return json({ detail: result.detail }, 409);
    }
    return json({ ok: true, changed: result.changed });
  }

  return null;
}
