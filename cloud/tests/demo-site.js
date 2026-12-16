// Temporary Vue + Worker + D1 demo. Isolated fixtures and synthetic Access identities only.
import { readFile, rm } from "node:fs/promises";
import { spawn } from "node:child_process";
import { isolatedSite } from "./isolated-site.js";

const demoDir = ".wrangler/demo-db";
if (process.argv.includes("--reset")) await rm(demoDir, { recursive: true, force: true, maxRetries: 5 });

const cleanup = [];
const site = await isolatedSite(
  { after: (fn) => cleanup.push(fn) },
  {
    async fetch(request) {
      const path = new URL(request.url).pathname;
      const type =
        path === "/nsmo.png"
          ? "image/png"
          : path === "/"
            ? "text/html"
            : path.endsWith(".js")
              ? "text/javascript"
              : path.endsWith(".css")
                ? "text/css"
                : null;
      if (!type || (path !== "/" && path !== "/nsmo.png" && !/^\/assets\/[\w.-]+$/.test(path)))
        return new Response(null, { status: 404 });
      return new Response(await readFile("../frontend/dist" + (path === "/" ? "/index.html" : path)), {
        headers: {
          "Content-Type": type + "; charset=utf-8",
          "Cache-Control": "no-store",
          "X-Frame-Options": "DENY",
        },
      });
    },
  },
  true,
  demoDir,
);
const api = await site.client("admin");
if (site.fresh) {
  const configs = (await api("/config")).workflows;
  for (const [workflow, { defaults }] of Object.entries(configs)) {
    const p = defaults.parameters;
    for (const [k, v] of Object.entries({
      month_time_limit: 15,
      stage_time_limit: 1,
      time_limit: 35,
      stage_seconds: 2,
      seed_seconds: 3,
      hard_seconds: 10,
      warm_start_seconds: 3,
      ot_seed_seconds: 3,
    })) {
      if (k in p) p[k] = v;
    }
    await api(
      "/config/" + workflow,
      {
        parameters: p,
        order: [
          workflow === "annual" ? "NIGHT_MONTH" : workflow === "tet_repair" ? "TET_CORE_FAIR" : "STABILITY",
        ],
      },
      200,
      "PUT",
    );
  }
}
const proc = spawn("python", ["-B", "../solver/runner.py", "--url", site.origin], {
  env: { ...process.env, AUTOSHIFT_ACCESS_JWT: site.tokens.solver },
  stdio: ["ignore", "inherit", "inherit"],
  windowsHide: true,
});
console.log("Local synthetic demo:", site.origin + "/#annual");
console.log(
  site.fresh
    ? "Demo D1 initialized at cloud/.wrangler/demo-db (preserved across restarts)."
    : "Demo D1 resumed from cloud/.wrangler/demo-db (run demo:reset for a fresh DB).",
);
let done = false;
async function close() {
  if (done) return;
  done = true;
  proc.kill();
  for (const fn of cleanup.reverse()) await fn();
  process.exit();
}
process.on("SIGINT", close);
process.on("SIGTERM", close);
