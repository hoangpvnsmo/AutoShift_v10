import { attendanceUi } from "../../frontend/tests/planning.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { validate } from "../src/repositories/attendance.js";
const days = Array.from({ length: 7 }, (_, i) => ({
  date: "2026-11-0" + (i + 2),
  weekday: i,
  minimum: i === 0 ? [1, 0, 1] : [0, 0, 0],
}));
const data = {
  days,
  holidays: [days[0].date, days[5].date],
  leave: 1,
  quota: 4,
  people: [
    {
      id: 1,
      shift: true,
      source: ["1,3", "P", "OFF", "BKD", "OFF", "CT", "OFF"],
      base: ["1", "P", "", "", "", "", ""],
    },
    {
      id: 2,
      shift: true,
      source: ["3", "2", "3", "1", "3", "3", "OFF"],
      base: ["3", "2", "3", "1", "3", "3", ""],
    },
    {
      id: 3,
      shift: false,
      source: ["OFF", "T", "T", "T", "T", "DT", "OFF"],
      base: ["", "+", "+", "+", "+", "", ""],
    },
  ],
};
function solve(data) {
  const r = spawnSync("python", ["-B", "../solver/runner.py", "--compute"], {
    input: JSON.stringify({ workflow: "attendance", data }),
    encoding: "utf8",
  });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}
test("attendance balances excess, shortage, holiday, double and P", () => {
  const { rows } = solve(data);
  assert.deepEqual(validate(data, rows), []);
  assert.equal(rows[1][0], "1");
  assert.equal(rows[1][1], "P");
  assert.equal(rows[3][0], "L");
  for (const [id, i, c] of [
    [1, 1, "+"],
    [3, 2, "1"],
    [3, 5, "+"],
    [2, 0, ""],
  ]) {
    const copy = structuredClone(rows);
    copy[id][i] = c;
    assert.ok(validate(data, copy).length);
  }
  assert.throws(() => validate(data, { ...rows, 1: rows[1].map(() => "1,3") }));
});
test("attendance refuses impossible shift minimum", () => {
  const copy = structuredClone(data);
  copy.days[0].minimum[0] = 3;
  assert.equal(solve(copy).error, "staff");
});

import { timeBook, holidayBook } from "../../frontend/src/attendance-excel.ts";
import { holidayRows } from "../../frontend/src/attendance.ts";
import { createRequire } from "node:module";
import worker from "../src/index.js";
import { isolatedSite } from "./isolated-site.js";
import { defaults } from "../src/services/catalog.js";
import { monthVersion } from "../src/repositories/year-data.js";
test("attendance exports balanced nights and actual double holiday duty", async () => {
  const Excel = createRequire(
    new URL("../../frontend/package.json", import.meta.url),
  )("exceljs");
  const book = new Excel.Workbook();
  await book.xlsx.load(
    await timeBook("2026-11", [{ id: 1, name: "Test", title: "TP" }], {
      1: ["1", "3"],
    }),
  );
  const sheet = book.worksheets[0];
  assert.equal(sheet.getCell("D11").value, "C3");
  assert.equal(sheet.getCell("A8").value, "STT");
  assert.equal(book.worksheets[1].getCell("D11").value, "+");
  assert.equal(book.worksheets[1].getCell("E11").value, "");
  const dates = [days[0].date, days[1].date];
  const rows = holidayRows(dates, [data], 8);
  assert.deepEqual(
    rows.map((p) => p.hours),
    [
      [16, 0],
      [8, 8],
    ],
  );
  const h = new Excel.Workbook();
  await h.xlsx.load(await holidayBook("Test", dates, rows));
  assert.equal(h.worksheets.length, 3);
  assert.equal(h.getWorksheet("Trực ca").getCell("F11").formula, "SUM(F9:F10)");
  assert.equal(h.worksheets[0].getCell("D9").value, null);
});
test("attendance D1: claim, balance, validate, save once and preserve official", async (t) => {
  const { db, client } = await isolatedSite(t);
  const api = await client("admin"),
    solver = await client("solver");
  const month = "2027-03",
    path = "/attendance/" + month;
  const schedule = Object.fromEntries(
    Array.from({ length: 31 }, (_, i) => [
      month + "-" + String(i + 1).padStart(2, "0"),
      Object.fromEntries(
        Array.from({ length: 21 }, (_, j) => [
          j + 1,
          j < 9 ? String(1 + (j % 3)) : "OFF",
        ]),
      ),
    ]),
  );
  schedule["2027-03-01"][10] = "LD";
  const { insert, digest } = await monthVersion(db, month, schedule, "test");
  await db.batch([
    insert,
    db
      .prepare(
        "INSERT INTO operation_months(month,current) SELECT month,id FROM month_versions WHERE digest=?",
      )
      .bind(digest),
  ]);
  const m = await api(path);
  const leader = m.people.find(p=>p.id===10);
  assert.equal(leader.source[0],"LD");
  assert.equal(leader.base[0],"+");
  assert.ok(!holidayRows(["2027-03-01"],[m],8).some(p=>p.id===10));
  const body = {
    revision: 0,
    stamp: m.stamp,
    order: m.people.map((p) => p.id),
    holidays: ["2027-03-06", "2027-03-08"],
    action: "solve",
  };
  const { id } = await api(path, body);
  assert.ok((await api("/jobs")).some((j) => j.id === id && j.workflow === "attendance"));
  const { job } = await solver("/solver/claim", {});
  assert.equal(job.id, id);
  const result = solve(job.data);
  assert.ok(result.rows, result.error);
  await solver("/solver/" + id + "/finish", result);
  assert.ok(!(await api("/jobs")).some((j) => j.id === id));
  const { rows } = await api(path + "?job=" + id);
  assert.deepEqual(rows, result.rows);
  const save = { ...body, rows, action: "save", confirmed: true };
  assert.equal((await api(path, save)).revision, 1);
  await api(path, save, 409);
  const after = await api(path);
  assert.deepEqual(after.saved.rows, rows);
  assert.deepEqual(after.people, m.people);
  await attendanceUi(after);
  const source = "/operations/" + month + "/official";
  const before = await api(source);
  const personnel = "/years/2027/personnel";
  const { order: expected, generation } = await api(personnel);
  const order = [expected[2], expected[1], expected[0], ...expected.slice(3)];
  const url = personnel + "-order";
  const employee = await client("employee");
  await employee(url, { order, expected }, 403, "PUT");
  await api(url, { order: order.map(() => 1), expected }, 400, "PUT");
  await api(url, { order, expected }, 200, "PUT");
  await api(url, { order, expected }, 409, "PUT");
  const sorted = await api(personnel);
  assert.equal(sorted.generation, generation);
  assert.deepEqual(
    sorted.people.map((p) => p.id),
    order,
  );
  const changed = await api(path);
  assert.deepEqual(changed.saved.rows, after.saved.rows);
  assert.equal(changed.saved.order, undefined);
  assert.deepEqual(
    changed.people.map((p) => p.id),
    order,
  );
  const live = await api(source);
  assert.deepEqual(live.employees, before.employees);
  assert.deepEqual(live.schedule, before.schedule);
  const { matrix } = await import("../../frontend/src/work-events.ts");
  const tracking = matrix(await api("/work-events"), { from: 2025, to: 2027 });
  assert.deepEqual(
    tracking.rows.map((r) => r.p.id),
    order,
  );
  const dates = [month + "-01"];
  const duties = holidayRows(dates, [changed], 8);
  assert.equal(duties[0].id, order[0]);
  const Excel = createRequire(
    new URL("../../frontend/package.json", import.meta.url),
  )("exceljs");
  const { writeSchedule } = await import("../../frontend/src/excel.ts");
  const roster = new Excel.Workbook();
  await roster.xlsx.load(await writeSchedule(live));
  assert.deepEqual(
    expected.map((_, i) => roster.worksheets[0].getCell(i + 3, 1).value),
    expected,
  );
  const excel = new Excel.Workbook();
  await excel.xlsx.load(
    await timeBook(month, changed.people, changed.saved.rows),
  );
  for (const sheet of excel.worksheets)
    assert.equal(sheet.getCell("B11").value, changed.people[0].name);
  const holiday = new Excel.Workbook();
  await holiday.xlsx.load(await holidayBook("Test", dates, duties));
  assert.equal(
    holiday.getWorksheet("Trực ca").getCell("B9").value,
    changed.people[0].name,
  );
  await api("/years", { year: 2028 }, 201);
  assert.deepEqual((await api("/years/2028/personnel")).order, order);
  await db
    .prepare(
      "INSERT INTO employee_profiles(year,employee_id,name,standalone) VALUES(2028,99,'New',1)",
    )
    .run();
  assert.deepEqual((await api("/years/2028/personnel")).order, [...order, 99]);
  assert.deepEqual((await api(personnel)).order, order);
});

test("holiday hours cross months and exclude OTHER except ĐĐVQG", async (t) => {
  const dates = ["2027-04-30", "2027-05-01"];
  const months = dates.map((date, i) => ({
    days: [{ date }],
    people: [
      { id: 1, shift: true, source: [i ? "1,3" : "2"] },
      { id: 2, shift: false, source: ["1,3"] },
      { id: 3, shift: true, source: ["CT"] },
    ],
  }));
  assert.deepEqual(
    holidayRows(dates, months, 6).map((p) => p.hours),
    [[6, 12]],
  );
  const { db, client } = await isolatedSite(t);
  const api = await client("admin");
  const month = "2027-03",
    day = month + "-01",
    schedule = Object.fromEntries(
      Array.from({ length: 31 }, (_, i) => [
        month + "-" + String(i + 1).padStart(2, "0"),
        { 1: "1", 2: "2", 3: "3", 4: "OFF" },
      ]),
    );
  const { insert, digest } = await monthVersion(db, month, schedule, "test");
  await db.batch([
    insert,
    db
      .prepare(
        "INSERT INTO operation_months(month,current,proposal,applied_generation) SELECT month,id,id,0 FROM month_versions WHERE digest=?",
      )
      .bind(digest),
  ]);
  for (const [employee_id, name, job_title] of [
    [88, "Other ĐĐVQG", "ĐĐVQG"],
    [89, "Other KSTS", "KSTS"],
  ]) {
    await api(
      "/years/2027/personnel",
      {
        employee_id,
        name,
        job_title,
        email: "",
        role: "OTHER",
        effective_from: day,
        notify_all_swaps: false,
        leader: false,
        can_night: false,
        can_morning: false,
        can_afternoon: false,
        admin_support: false,
        admin_holiday_support: false,
      },
      201,
    );
  }
  await api(
    "/operations/policy",
    {
      revision: 0,
      proposed: { ...defaults, leaders: 0, headcount: 1, overlap: "warn" },
      official: { ...defaults, leaders: 0, headcount: 1, overlap: "warn" },
    },
    200,
    "PUT",
  );
  await api("/operations/" + month + "/official/edit", {
    revision: (await api("/operations/" + month + "/official")).revision,
    accept: true,
    cells: [
      { day, employee_id: 88, code: "1" },
      { day, employee_id: 89, code: "1" },
    ],
  });
  const att = await api("/attendance/" + month);
  const dd = att.people.find((p) => p.id === 88);
  const ks = att.people.find((p) => p.id === 89);
  assert.equal(dd.shift, true);
  assert.equal(dd.base[0], "1");
  assert.equal(ks.shift, false);
  assert.equal(ks.base[0], "+");
  assert.deepEqual(
    holidayRows([day], [att], 8).map((r) => r.id),
    [1, 2, 3, 88],
  );
});
test("attendance rejects capacity shortfall instead of exceeding quota", () => {
  const copy = structuredClone(data);
  for (const day of copy.days) day.minimum = [1, 1, 1];
  assert.equal(solve(copy).error, "capacity");
});

test("Solver heartbeat keeps long jobs alive and releases a lost claim without replay", async t => {
  const { db, env, client } = await isolatedSite(t);
  const solver = await client("solver");
  const insert = db.prepare(`INSERT INTO jobs(workflow,year,month,status,actor,created_at,request_json,source_generation)
    VALUES('attendance',2027,?,'queued','test','2020-01-01','{}',0) RETURNING id`);
  const first = await insert.bind("2027-01").first("id");
  const second = await insert.bind("2027-02").first("id");
  const path = "/solver/" + first;
  const state = () => db.prepare("SELECT status,heartbeat_at FROM jobs WHERE id=?").bind(first).first();
  assert.equal((await solver("/solver/claim", {})).job.id, first);
  assert.ok((await state()).heartbeat_at > 0);
  await db.prepare("UPDATE jobs SET heartbeat_at=unixepoch()-600 WHERE id=?").bind(first).run();
  const before = await state();
  await solver(path + "/heartbeat", {probe:true});
  assert.deepEqual(await state(), before);
  await worker.scheduled({}, env);
  assert.equal((await solver("/solver/claim", {})).job, null);
  assert.equal((await solver(path + "/heartbeat", {})).running, true);
  assert.ok((await state()).heartbeat_at > before.heartbeat_at);
  await db.prepare("UPDATE jobs SET heartbeat_at=unixepoch()-901 WHERE id=?").bind(first).run();
  await worker.scheduled({}, env);
  await worker.scheduled({}, env);
  assert.equal((await state()).status, "interrupted");
  assert.equal((await solver(path + "/heartbeat", {})).running, false);
  await solver(path + "/finish", {failure:"solver"}, 409);
  assert.equal((await state()).status, "interrupted");
  assert.equal(await db.prepare("SELECT COUNT(*) AS n FROM events WHERE action='Solver mất kết nối'").first("n"), 1);
  assert.equal((await solver("/solver/claim", {})).job.id, second);
  for (const [sql, index] of [
    ["SELECT id FROM jobs WHERE status='queued' ORDER BY id LIMIT 1", "jobs_status"],
    ["SELECT COUNT(*) FROM registrations WHERE month='2027-01'", "registrations_month"],
  ]) {
    const plan = await db.prepare("EXPLAIN QUERY PLAN " + sql).all();
    assert.ok(plan.results.some(r => r.detail.includes(index)), index);
  }
});
