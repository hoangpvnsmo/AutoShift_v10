import { interruptStaleJobs } from "./repositories/solver.js";
import { syncSheets } from "./services/sheets.js";
import { deliverMail } from "./services/mail.js";
import { authenticate } from "./auth/access.js";
import { checkDatabase } from "./database/health.js";
import { findActiveUser } from "./auth/users.js";
import { createCsrfToken, verifyWriteRequest } from "./auth/csrf.js";
import { getBootstrap, listJobs } from "./routes/bootstrap.js";
import { personnelRoute } from "./routes/personnel.js";
import { catalogRoute } from "./routes/catalog.js";
import { planningRoute } from "./routes/planning.js";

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
    await Promise.all([
      deliverMail(env, 10),
      interruptStaleJobs(env.DB),
      syncSheets(env).catch(() => console.error("Google Sheets sync unavailable")),
    ]);
  },
  async fetch(request, env, ctx) {
    try {
      const url = new URL(request.url);
      const path = url.pathname;
      const method = request.method;

      const identity = await authenticate(request, env);
      if (!identity) {
        return json({ ok: false, message: "Unauthorized" }, 401);
      }

      // Protect all browser write APIs
      let writeUser = null;
      const isApi = path === "/api" || path.startsWith("/api/");
      const isWrite = !["GET", "HEAD", "OPTIONS"].includes(method);

      if (isApi && isWrite) {
        if (!(await verifyWriteRequest(request, env))) {
          return json(
            { detail: "Yêu cầu không hợp lệ. Vui lòng tải lại trang." },
            403,
          );
        }

        writeUser = await findActiveUser(env.DB, identity.email);
        if (!writeUser) {
          return json(
            { detail: "Tài khoản chưa được cấp quyền hoặc đã bị khóa." },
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

      // Current AutoShift user (used by local Python Solver and session checks)
      if (method === "GET" && path === "/api/auth/me") {
        const user = await findActiveUser(env.DB, identity.email);
        if (!user) {
          return json(
            { detail: "Tài khoản AutoShift chưa được cấp quyền hoặc đã bị khóa." },
            403,
          );
        }
        return json({
          user,
          csrf: await createCsrfToken(request, env),
        });
      }

      // System and database health checks
      if (method === "GET" && path === "/api/health") {
        return json({
          ok: true,
          application: env.APP_NAME,
          version: env.APP_VERSION,
          environment: env.ENVIRONMENT,
          timestamp: new Date().toISOString(),
        });
      }

      if (method === "GET" && path === "/api/health/database") {
        const result = await checkDatabase(env.DB);
        return json(
          { ok: result.connected, database: "D1", connected: result.connected },
          result.connected ? 200 : 503,
        );
      }

      // Bootstrap and job list
      if (
        method === "GET" &&
        (path === "/api/bootstrap" || path === "/api/jobs")
      ) {
        const user = await findActiveUser(env.DB, identity.email);
        if (!user) {
          return json(
            { detail: "Tài khoản chưa được cấp quyền hoặc đã bị khóa." },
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

        if (user.role !== "admin") {
          return json({ detail: "Chức năng dành cho người quản lý." }, 403);
        }
        return json(await listJobs(env.DB));
      }

      const personnel = await personnelRoute(
        request,
        env,
        identity,
        writeUser,
        json,
      );
      if (personnel) return personnel;

      const planning = await planningRoute(
        request,
        env,
        identity,
        writeUser,
        json,
        () => {
          ctx?.waitUntil(deliverMail(env));
        },
      );
      if (planning) return planning;

      const catalog = await catalogRoute(
        request,
        env.DB,
        identity.email,
        writeUser,
        json,
        env,
      );
      if (catalog) return catalog;

      // Serve Vue frontend
      if (!isApi) {
        return env.ASSETS.fetch(request);
      }

      return json({ ok: false, message: "API not found" }, 404);
    } catch (error) {
      console.error("Worker request failed", error.name);
      return json({ ok: false, message: "Internal server error" }, 500);
    }
  },
};
