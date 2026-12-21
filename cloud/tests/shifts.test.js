import { shiftSettingsUi } from "../../frontend/tests/planning.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { isolatedSite } from "./isolated-site.js";
import { readYearContext } from "../src/repositories/context.js";
import { configureMonth, monthRows, validateShifts } from "../src/services/shifts.js";
import { dayInputs, boardChecks } from "../src/services/operations.js";
import { defaults } from "../src/services/catalog.js";

const rows = ["00:00", "08:00", "16:00"].map((start, i) => ({
  hours: { start, end: ["08:00", "16:00", "00:00"][i], start_day_offset: 0, end_day_offset: i === 2 ? 1 : 0 },
  min_staff: 3,
  exact_staff: 3,
  min_leaders: 1,
  partners: 1,
}));
test("Shift intervals, headcount and per-shift operational checks", () => {
  validateShifts(rows);
  const bad = structuredClone(rows);
  bad[0].hours.end = "08:01";
  assert.throws(() => validateShifts(bad));
  bad[0].hours = { start: "22:00", end: "06:00", start_day_offset: -1, end_day_offset: 0 };
  bad[2].hours.end = "22:00";
  bad[2].hours.end_day_offset = 0;
  validateShifts(bad);
  bad[0].exact_staff = 2;
  assert.throws(() => validateShifts(bad));
  const day = "2027-01-01";
  const inputs = dayInputs(
    day,
    {},
    { 1: { ...rows[0], partners: 2 }, 2: rows[1], 3: rows[2] },
    {},
    { ...defaults, headcount: 5 },
  );
  assert.equal(inputs.staffing[0].exact, 3);
  const result = boardChecks([inputs], { [day]: { 1: "1" } }, defaults, { 1: "3" });
  assert.ok(result.issues.some((x) => x.shift === 1 && x.rule === "overlap" && x.message.includes("1/2")));
});

test("A special first day is preserved unless replacement is explicit", () => {
  const month = "2027-01",
    days = ["2027-01-01", "2027-01-02", "2027-01-03"];
  const ctx = {
    days,
    months: { [month]: { rules: {} } },
    holidays: {},
    standard_work: { [month]: {} },
    demands: Object.fromEntries(days.map((d) => [d, {}])),
  };
  configureMonth(ctx, month, rows, null);
  Object.assign(ctx.demands[days[0]][1], { min_staff: 4, exact_staff: 4 });
  assert.equal(monthRows(ctx, month)[0].min_staff, 3);
  configureMonth(ctx, month, rows, null);
  assert.equal(ctx.demands[days[0]][1].min_staff, 4);
  const next = structuredClone(rows);
  next[0].exact_staff = 5;
  assert.throws(() => configureMonth(structuredClone(ctx), month, next, null));
  configureMonth(ctx, month, next, null, true);
  assert.equal(ctx.demands[days[0]][1].exact_staff, 5);
});

test("Fresh year → shifts → history → Annual and inherited leap-year quotas", async (t) => {
  const { db, client, origin, tokens } = await isolatedSite(t, null, false);
  const api = await client("admin"),
    employee = await client("employee");
  const year = 2027,
    root = "/years/2027",
    url = root + "/shifts";
  await api("/years", { year }, 201);
  await employee(url, undefined, 403);
  await employee(url, {}, 403, "PUT");
  for (let i = 1; i <= 17; i++)
    await api(
      root + "/personnel",
      {
        employee_id: i,
        name: "Test " + (i === 2 ? 1 : i),
        job_title: "",
        email: "",
        role: i === 17 ? "OTHER" : i <= 13 ? "SHIFT" : "ADMIN",
        effective_from: "2027-01-01",
        notify_all_swaps: false,
        leader: i <= 6,
        can_night: i <= 13,
        can_morning: i <= 13,
        can_afternoon: i <= 13,
        admin_support: false,
        admin_holiday_support: false,
      },
      201,
    );
  const rename = (name, profile_revision) =>
    api(root + "/personnel/2/profile", { name, profile_revision, job_title: "", email: "", notify_all_swaps: false }, 200, "PATCH");
  await rename("Test 2", 0);
  const job = { year, workflow: "annual" };
  await api("/jobs", job, 400);
  const rule = { max_consecutive_nights: 3, max_consecutive_shift_days: 5, min_rest_hours: 8 };
  const updateCalendar = async (holidays) =>
    api(
      root + "/calendar",
      {
        generation: (await api(url)).generation,
        holidays: holidays.map((day) => ({ day, name: "Test" })),
        core_days: [],
        rules: rule,
      },
      200,
      "PUT",
    );
  await updateCalendar(["2027-01-01", "2027-01-02"]);
  const view = await api(url);
  assert.deepEqual(view.people.slice(0, 2), [{id:"1",name:"Test 1"}, {id:"2",name:"Test 2"}]);
  assert.equal(new Set(view.people.map(p=>p.name)).size,16);
  await shiftSettingsUi(view);
  assert.equal(view.people.length, 16);
  assert.equal(view.months[0].auto, 20);
  const body = { generation: view.generation, from: 1, to: 12, rows, quotas: Array(12).fill(null) };
  body.quotas[1] = 20;
  await api(url, { ...body, quotas: [40] }, 400, "PUT");
  await api(url, body, 200, "PUT");
  await api(url, body, 409, "PUT");
  await api("/jobs", job, 400);
  const { generation, history } = await api(url);
  for (const [day, people] of Object.entries(history))
    for (const id in people)
      people[id] = day.endsWith("31") && Number(id) <= 9 ? String(1 + ((Number(id) - 1) % 3)) : "OFF";
  const priorDay = Object.keys(history).sort()[0];
  history[priorDay][1] = "LD";
  await api(url, { ...body, generation, history }, 200, "PUT");
  await rename("Test renamed", 1);
  const renamed = await api(url);
  assert.deepEqual(renamed.people[1], { id: "2", name: "Test renamed" });
  assert.deepEqual(renamed.history, history);
  await updateCalendar(["2027-01-02", "2027-02-01"]);
  const { context } = await readYearContext(db, year);
  assert.equal(context.standard_work["2027-01"][1], 21);
  assert.equal(context.standard_work["2027-02"][1], 20);
  assert.equal(Object.keys(context.demands).length, 365);
  assert.ok(Object.values(context.demands).every((row) => row[3].min_staff === 3));
  assert.match((await api("/jobs", job, 400)).detail, /19 ngày/);
  // Manual quota survives calendar edits, but Feb now has only 19 eligible office days.
  await api(
    url,
    { ...body, generation: (await api(url)).generation, from: 2, to: 2, quotas: [null] },
    200,
    "PUT",
  );
  assert.equal((await readYearContext(db, year)).context.standard_work["2027-02"][1], 19);
  await api("/years", { year: 2028 }, 201);
  const leap = (await readYearContext(db, 2028)).context;
  assert.equal(leap.standard_work["2028-02"][1], 21);
  assert.equal(leap.demands["2028-02-29"][2].min_staff, 3);
  assert.deepEqual(leap.holidays, {});
  const configs = (await api("/config")).workflows;
  async function start(workflow, options, order) {
    const parameters = configs[workflow].defaults.parameters;
    for (const [k, v] of Object.entries({
      month_time_limit: 15,
      stage_time_limit: 1,
      time_limit: 35,
      stage_seconds: 2,
      seed_seconds: 3,
      hard_seconds: 10,
      warm_start_seconds: 3,
      ot_seed_seconds: 3,
    }))
      if (k in parameters) parameters[k] = v;
    await api("/config/" + workflow, { parameters, order: [order] }, 200, "PUT");
    return (await api("/jobs", { year, workflow, ...options }, 202)).id;
  }
  const annual = await start("annual", {}, "NIGHT_MONTH");
  if (!process.env.TEST_SHIFT_SOLVER) {
    const { job } = await (await client("solver"))("/solver/claim", {});
    assert.equal(job.context.demands["2027-03-15"][2].exact_staff, 3);
    assert.equal(job.context.boundary[priorDay][1],"T");
    assert.equal((await readYearContext(db, year)).context.boundary[priorDay][1],"LD");
    await api("/jobs/" + annual + "/cancel", {});
    return;
  }
  async function solve(id) {
    await promisify(execFile)("python", ["-B", "../solver/runner.py", "--url", origin, "--once"], {
      env: { ...process.env, AUTOSHIFT_ACCESS_JWT: tokens.solver },
      timeout: 280000,
      windowsHide: true,
    });
    const result = await api("/jobs/" + id);
    assert.equal(result.status, "succeeded", result.log);
    assert.ok(result.report.validation.valid);
    console.log(result.workflow, result.report.target_status);
    await api("/jobs/" + id + "/apply", {});
  }
  await solve(annual);
  const next = await api(url);
  const vid = await db
    .prepare("SELECT version_id FROM revision_months WHERE month='2027-03' LIMIT 1")
    .first();
  await db
    .prepare("INSERT INTO operation_months(month,current) VALUES('2027-03',?)")
    .bind(vid.version_id)
    .run();
  await api(url, { generation: next.generation, from: 3, to: 3, rows, quotas: [null] }, 409, "PUT");
  const changed = structuredClone(rows);
  changed[1].partners = 2;
  await api(
    url,
    { generation: next.generation, from: 12, to: 12, rows: changed, quotas: [null] },
    200,
    "PUT",
  );
  assert.equal((await readYearContext(db, year)).context.demands["2027-12-01"][2].partners, 1);
  await api("/jobs", { year, workflow: "year_balance", start_month: 12 }, 409);
  const replan = await start("replan", { effective_from: "2027-12-01" }, "STABILITY");
  await solve(replan);
  const final = (await readYearContext(db, year)).context;
  assert.equal(final.demands["2027-12-01"][2].partners, 2);
  assert.equal(final.demands["2027-11-30"][2].partners, 1);
  assert.equal((await api(url)).months[11].pending, false);
});
