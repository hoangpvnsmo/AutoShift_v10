import { deliverMail } from "./services/mail.js";
import { authenticate } from "./auth/access.js";
import { checkDatabase } from "./database/health.js";
import { findActiveUser } from "./auth/users.js";
import { createCsrfToken, verifyWriteRequest } from "./auth/csrf.js";
import { getBootstrap, listJobs } from "./routes/bootstrap.js";

import { catalogRoute } from "./routes/catalog.js";
import { planningRoute } from "./routes/planning.js";
import { isValidYear } from "./services/years.js";
import { createDraftYear } from "./repositories/context.js";
import {
  readPersonnel,
  createDraftPersonnel,
  updatePersonnelProfile,
} from "./repositories/personnel.js";
import { parseNewPerson, parseProfile } from "./services/personnel.js";
import {
  savePersonnelEdit,
  cancelPendingChange,
} from "./repositories/personnel-edit.js";
import { parseStaffingChange } from "./services/staffing.js";
import { linkedAccount, parseNewAccount, parseAccountEdit } from "./services/accounts.js";

import { createAccount, updateAccount } from "./repositories/accounts.js";
function json(data, status = 200) {
  return Response.json(data, {
    status,
    headers: {
      "Cache-Control": "no-store",
    },
  });
}

export default {
  async scheduled(_event, env) {
    await deliverMail(env, 10);
  },
  async fetch(request, env, ctx) {
    try {
      const url = new URL(request.url);
      const path = url.pathname;
      const method = request.method;

      const identity = await authenticate(request, env);

      if (!identity) {
        return json(
          {
            ok: false,
            message: "Unauthorized",
          },
          401,
        );
      }
      // Protect all browser write APIs
      let writeUser = null;

      const isApi = path === "/api" || path.startsWith("/api/");

      const isWrite = !["GET", "HEAD", "OPTIONS"].includes(method);

      if (isApi && isWrite) {
        if (!(await verifyWriteRequest(request, env))) {
          return json(
            {
              detail: "Yêu cầu không hợp lệ. Vui lòng tải lại trang.",
            },
            403,
          );
        }

        writeUser = await findActiveUser(env.DB, identity.email);

        if (!writeUser) {
          return json(
            {
              detail: "Tài khoản chưa được cấp quyền hoặc đã bị khóa.",
            },
            403,
          );
        }
      }
      // Authentication state
      if (method === "GET" && path === "/api/auth/state") {
        return json({
          setup_required: false,
          auth_mode: "cloudflare_access",
        });
      }

      // Current AutoShift user
      if (method === "GET" && path === "/api/auth/me") {
        const user = await findActiveUser(env.DB, identity.email);

        if (!user) {
          return json(
            {
              detail:
                "Tài khoản AutoShift chưa được cấp quyền hoặc đã bị khóa.",
            },
            403,
          );
        }

        return json({
          user,
          csrf: await createCsrfToken(request, env),
        });
      }

      // System health check
      if (method === "GET" && path === "/api/health") {
        return json({
          ok: true,
          application: env.APP_NAME,
          version: env.APP_VERSION,
          environment: env.ENVIRONMENT,
          timestamp: new Date().toISOString(),
        });
      }

      // Database health check
      if (method === "GET" && path === "/api/health/database") {
        const result = await checkDatabase(env.DB);

        return json(
          {
            ok: result.connected,
            database: "D1",
            connected: result.connected,
          },
          result.connected ? 200 : 503,
        );
      }

      // Verify Zero Trust identity
      if (method === "GET" && path === "/api/auth/access-check") {
        return json({
          authenticated: true,
          email: identity.email,
        });
      }

      // Bootstrap and job list
      if (
        method === "GET" &&
        (path === "/api/bootstrap" || path === "/api/jobs")
      ) {
        const user = await findActiveUser(env.DB, identity.email);

        if (!user) {
          return json(
            {
              detail: "Tài khoản chưa được cấp quyền hoặc đã bị khóa.",
            },
            403,
          );
        }

        if (path === "/api/bootstrap") {
          const [data, csrf, jobs] = await Promise.all([
            getBootstrap(env.DB, user, env.APP_VERSION),
            createCsrfToken(request, env),
            user.role === "admin" ? listJobs(env.DB) : Promise.resolve([]),
          ]);

          return json({ ...data, csrf, jobs });
        }

        if (path === "/api/jobs") {
          if (user.role !== "admin") {
            return json(
              {
                detail: "Chức năng dành cho người quản lý.",
              },
              403,
            );
          }

          return json(await listJobs(env.DB));
        }
      }

      // Create new year
      if (method === "POST" && path === "/api/years") {
        if (writeUser?.role !== "admin") {
          return json(
            {
              detail: "Chỉ quản trị viên được tạo năm.",
            },
            403,
          );
        }

        let payload;

        try {
          payload = await request.json();
        } catch {
          return json(
            {
              detail: "Dữ liệu JSON không hợp lệ.",
            },
            400,
          );
        }

        if (!isValidYear(payload?.year) || Object.keys(payload).length !== 1) {
          return json(
            {
              detail: "Năm phải là số nguyên từ 2000 đến 2100.",
            },
            400,
          );
        }

        const year = payload.year;
        try {
          const result = await createDraftYear(env.DB, year, writeUser);

          return json(
            {
              ok: true,
              ...result,
              input_status: "draft",
            },
            201,
          );
        } catch (error) {
          if (String(error.message).includes("stale_personnel_edit"))
            return json({detail:"Nhân sự năm trước đã thay đổi. Hãy tạo lại năm."},409);
          if (
            String(error.message).includes(
              "UNIQUE constraint failed: years.year",
            )
          ) {
            return json(
              {
                detail: "Năm đã tồn tại.",
              },
              409,
            );
          }

          throw error;
        }
      }
      // Read personnel
      const personnelMatch = path.match(/^\/api\/years\/(\d{4})\/personnel$/);

      if (method === "GET" && personnelMatch) {
        const user = await findActiveUser(env.DB, identity.email);

        if (!user) {
          return json(
            {
              detail: "Tài khoản chưa được cấp quyền.",
            },
            403,
          );
        }

        const year = Number(personnelMatch[1]);

        const month = url.searchParams.get("month") ?? `${year}-01`;

        if (
          !isValidYear(year) ||
          !/^\d{4}-(0[1-9]|1[0-2])$/.test(month) ||
          !month.startsWith(`${year}-`)
        ) {
          return json(
            {
              detail: "Tháng không thuộc năm đã chọn.",
            },
            400,
          );
        }

        const data = await readPersonnel(env.DB, year, month, user);

        if (!data) {
          return json(
            {
              detail: "Năm chưa được khởi tạo.",
            },
            404,
          );
        }

        return json(data);
      }

      // Create personnel
      if (method === "POST" && personnelMatch) {
        if (writeUser?.role !== "admin") {
          return json(
            {
              detail: "Chỉ quản trị viên được thêm nhân sự.",
            },
            403,
          );
        }

        const year = Number(personnelMatch[1]);

        if (!isValidYear(year)) {
          return json(
            {
              detail: "Năm không hợp lệ.",
            },
            400,
          );
        }

        let person;

        try {
          const { account, ...fields } = await request.json();
          person = parseNewPerson(year, fields);
          if (account?.expected) throw new Error("Không thể gắn tài khoản cũ khi thêm nhân sự.");
          person.account = linkedAccount(account, year, person.employee_id, person.name, writeUser);
        } catch (error) {
          return json(
            {
              detail: error.message,
            },
            400,
          );
        }

        const result = await createDraftPersonnel(
          env.DB,
          year,
          person,
          writeUser,
        );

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
          return json(
            {
              detail: "Chỉ quản trị viên được sửa hồ sơ.",
            },
            403,
          );
        }

        const year = Number(profileMatch[1]);
        const id = Number(profileMatch[2]);

        if (!isValidYear(year) || !Number.isSafeInteger(id) || id < 1) {
          return json(
            {
              detail: "Năm hoặc ID nhân sự không hợp lệ.",
            },
            400,
          );
        }

        let profile;

        try {
          profile = parseProfile(await request.json());
        } catch (error) {
          return json(
            {
              detail: error.message,
            },
            400,
          );
        }

        const result = await updatePersonnelProfile(
          env.DB,
          year,
          id,
          profile,
          writeUser,
        );

        if (result.status === "missing") {
          return json(
            {
              detail: "Không tìm thấy hồ sơ nhân sự.",
            },
            404,
          );
        }

        if (result.status === "conflict") {
          return json(
            {
              detail: "Hồ sơ đã được thay đổi. Vui lòng tải lại trang.",
            },
            409,
          );
        }

        return json({
          ok: true,
          ...result,
        });
      }

      // Combined personnel edit
      const editPersonMatch = path.match(
        /^\/api\/years\/(\d{4})\/personnel\/(\d+)$/,
      );

      if (method === "PATCH" && editPersonMatch) {
        if (writeUser?.role !== "admin") {
          return json(
            {
              detail: "Chỉ quản trị viên được sửa nhân sự.",
            },
            403,
          );
        }

        const year = Number(editPersonMatch[1]);
        const id = Number(editPersonMatch[2]);

        if (!isValidYear(year) || !Number.isSafeInteger(id) || id < 1) {
          return json(
            {
              detail: "Năm hoặc ID không hợp lệ.",
            },
            400,
          );
        }

        let profile;
        let staffing;
        let account;
        let generation;

        try {
          const payload = await request.json();

          profile = parseProfile(payload.profile);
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
          return json(
            {
              detail: error.message,
            },
            400,
          );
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
          return json(
            {
              detail: "Không tìm thấy nhân sự.",
            },
            404,
          );
        }

        if (result.status === "conflict") {
          return json(
            {
              detail: result.detail ?? "Dữ liệu đã thay đổi. Vui lòng tải lại trang.",
            },
            409,
          );
        }

        if (result.status === "unsupported") {
          return json(
            {
              detail:
                "Chức năng chuyển nhân sự độc lập sang đi ca chưa được hỗ trợ.",
            },
            409,
          );
        }

        if (result.status === "invalid") {
          return json(
            {
              detail: result.detail,
            },
            400,
          );
        }

        return json({
          ok: true,
          ...result,
        });
      }
      // Cancel pending personnel change
      const cancelChangeMatch = path.match(/^\/api\/personnel-changes\/(\d+)$/);

      if (method === "DELETE" && cancelChangeMatch) {
        if (writeUser?.role !== "admin") {
          return json(
            {
              detail: "Chỉ quản trị viên được hủy thay đổi.",
            },
            403,
          );
        }

        const id = Number(cancelChangeMatch[1]);

        if (!Number.isSafeInteger(id) || id < 1) {
          return json(
            {
              detail: "ID thay đổi không hợp lệ.",
            },
            400,
          );
        }

        const result = await cancelPendingChange(env.DB, id, writeUser);

        if (result.status === "missing") {
          return json(
            {
              detail: "Không tìm thấy thay đổi đang chờ Replan.",
            },
            404,
          );
        }

        return json({ ok: true });
      }
      // Create application account
      if (method === "POST" && path === "/api/accounts") {
        if (writeUser?.role !== "admin") {
          return json(
            {
              detail: "Chỉ quản trị viên được tạo tài khoản.",
            },
            403,
          );
        }

        let account;

        try {
          const body = await request.json();
          if (body.employee_id != null || "username" in body)
            throw new Error("Hãy cấp tài khoản nhân viên trong hồ sơ nhân sự.");
          account = parseNewAccount({ ...body, employee_id: null });
        } catch (error) {
          return json(
            {
              detail: error.message,
            },
            400,
          );
        }

        const result = await createAccount(env.DB, account, writeUser);

        if (result.status === "conflict") {
          return json(
            {
              detail: result.detail,
            },
            409,
          );
        }

        return json(
          {
            ok: true,
            account: result.account,
          },
          201,
        );
      }
      // Update application account
      const accountMatch = path.match(/^\/api\/accounts\/(\d+)$/);

      if (method === "PATCH" && accountMatch) {
        if (writeUser?.role !== "admin") {
          return json(
            {
              detail: "Chỉ quản trị viên được sửa tài khoản.",
            },
            403,
          );
        }

        const id = Number(accountMatch[1]);

        if (!Number.isSafeInteger(id) || id < 1) {
          return json(
            {
              detail: "ID tài khoản không hợp lệ.",
            },
            400,
          );
        }

        let account;

        try {
          account = parseAccountEdit(await request.json());
        } catch (error) {
          return json(
            {
              detail: error.message,
            },
            400,
          );
        }

        const result = await updateAccount(env.DB, id, account, writeUser, true);

        if (result.status === "forbidden") {
          return json({ detail: result.detail }, 403);
        }

        if (result.status === "conflict") {
          return json({ detail: result.detail }, 409);
        }

        return json({
          ok: true,
          changed: result.changed,
        });
      }
      const planning = await planningRoute(request, env, identity, writeUser, json, () => {
        ctx?.waitUntil(deliverMail(env));
      });
      if (planning) return planning;
      const catalog = await catalogRoute(request, env.DB, identity.email, writeUser, json, env);
      if (catalog) return catalog;
      // Serve Vue frontend
      if (path !== "/api" && !path.startsWith("/api/")) {
        return env.ASSETS.fetch(request);
      }

      return json(
        {
          ok: false,
          message: "API not found",
        },
        404,
      );
    } catch (error) {
      console.error("Worker request failed", error.name);

      return json(
        {
          ok: false,
          message: "Internal server error",
        },
        500,
      );
    }
  },
};
