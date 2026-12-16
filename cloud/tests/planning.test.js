import { isolatedSite } from "./isolated-site.js";
import { readConfigs } from "../src/services/catalog.js";
import test from "node:test";
import assert from "node:assert/strict";
import {
  jobOptions,
  assertSchedule,
} from "../src/services/planning.js";
import { packChanges } from "../src/repositories/publication.js";
import { liveRoster } from "../src/services/operations.js";
import { planningRoute } from "../src/routes/planning.js";
const year = 2096;
const row = { year, current_revision_id: 1, demo: 0 };
const now = Date.parse("2096-01-31T17:00:00Z");
const parse = (body) => jobOptions({ year, ...body }, row, [], now);

test("Balance and Replan enforce first day, year and Vietnam date boundary", () => {
  assert.equal(
    parse({ workflow: "year_balance", start_month: 2 }).start_month,
    2,
  );
  assert.throws(() => parse({ workflow: "year_balance", start_month: 1 }));
  assert.throws(() =>
    parse({ workflow: "year_balance", start_month: 2, staff_per_shift: 3 }),
  );
  for (const effective_from of [
    "2096-02-02",
    "2096-01-01",
    "2097-04-01",
    "2096-13-01",
  ]) {
    assert.throws(() => parse({ workflow: "replan", effective_from }));
  }
  assert.equal(
    parse({
      workflow: "replan",
      effective_from: "2096-02-01",
      staff_per_shift: 4,
    }).staff_per_shift,
    4,
  );
  assert.throws(() =>
    parse({
      workflow: "replan",
      effective_from: "2096-02-01",
      staff_per_shift: 0,
    }),
  );
});
test("Repair checks month, year, core holiday and simulation permission", () => {
  const request = { year, workflow: "tet_repair", month: "2096-02" };
  assert.throws(() => parse(request));
  assert.throws(() => parse({ workflow: "repair", month: "2095-12" }));
  assert.throws(() =>
    parse({
      workflow: "repair",
      month: "2096-02",
      simulation_as_of: "2095-01-01T00:00:00Z",
    }),
  );
  assert.throws(() =>
    jobOptions(
      request,
      { ...row, current_revision_id: null },
      ["2096-02-29"],
      now,
    ),
  );
  assert.deepEqual(
    jobOptions(request, row, ["2096-01-01", "2096-02-29"], now).core_days,
    ["2096-02-29"],
  );
});
test("Replan ignores old manual goals without changing supported objectives or parameters", () => {
  const defaults = readConfigs([]).workflows.replan.defaults;
  const parameters = { ...defaults.parameters, workers: 1 };
  const load = (order) => readConfigs([{
    workflow: "replan", payload_json: JSON.stringify({ order, parameters }),
  }]).workflows.replan;
  const keep = defaults.order.slice(0, 2).reverse();
  const result = load(["ANNOUNCED_KEEP", ...keep, "PREFERENCES"]);
  assert.deepEqual(result.order, keep);
  assert.deepEqual(result.parameters, parameters);
  assert.deepEqual(load(["PREFERENCES"]).order, defaults.order);
});

test("A solver result cannot drop dates, use extra IDs or apply operational double shifts", () => {
  const ctx = { days: ["d"], staff: { d: { 1: { role: "SHIFT" } } } };
  assert.doesNotThrow(() => assertSchedule(ctx, { d: { 1: "2" } }));
  for (const output of [
    {},
    { d: {} },
    { d: { 1: "1,3" } },
    { d: { 1: "T" } },
    { d: { 2: "OFF" } },
  ])
    assert.throws(() => assertSchedule(ctx, output));
});
test("Recall keeps manual notes and double shifts outside planning input", () => {
  const before = { d: { 1: "1", 2: "3" } },
    after = { d: { 1: "1,3", 2: "OFF" } },
    notes = { "d:1": "Test" };
  const delta = JSON.parse(packChanges(before, after, notes));
  assert.deepEqual(liveRoster(before, delta, []), { live: after, notes });
  assert.throws(() => packChanges(before, { d: { 2: "OFF" } }));
});
test("Solver routes fail closed when no solver identity is configured", async () => {
  const req = new Request("https://example.invalid/api/solver/claim", {
    method: "POST",
  });
  const result = await planningRoute(
    req,
    {},
    { email: "test@example.invalid" },
    { role: "admin" },
    (_, status) => status,
  );
  assert.equal(result, 403);
});

test("Loopback demo serves Vue assets but guards API and unknown paths", async (t) => {
  const { origin } = await isolatedSite(t, {
    fetch: () => new Response("asset"),
  }, false);
  for (const path of ["/", "/nsmo.png", "/assets/app.js", "/assets/app.css"]) {
    const response = await fetch(origin + path);
    assert.equal(response.status, 200);
    assert.equal(await response.text(), "asset");
  }
  for (const path of ["/private", "/api/auth/me"]) {
    assert.equal((await fetch(origin + path)).status, 401);
  }
  const me = await fetch(origin + "/api/auth/me", {
    headers: { "Sec-Fetch-Site": "same-origin" },
  });
  assert.equal(me.status, 200);
});

test("Solver connection check verifies identity without consuming a queued job", async t => {
  const { isolatedSite } = await import("./isolated-site.js");
  const { execFile } = await import("node:child_process");
  const { promisify } = await import("node:util");
  const { db, origin, tokens, client } = await isolatedSite(t);
  const api = await client("admin");
  const { id } = await api("/jobs", { year: 2027, workflow: "annual" }, 202);
  const probe = role => promisify(execFile)("python",
    ["-B", "../solver/runner.py", "--url", origin, "--check"],
    {env:{...process.env, AUTOSHIFT_ACCESS_JWT:tokens[role]}, windowsHide:true, timeout:30000});
  assert.match((await probe("solver")).stdout, /Solver access OK/);
  await assert.rejects(probe("admin"), /HTTP 403 .*heartbeat/);
  assert.equal((await db.prepare("SELECT status FROM jobs WHERE id=?").bind(id).first()).status,"queued");
});
