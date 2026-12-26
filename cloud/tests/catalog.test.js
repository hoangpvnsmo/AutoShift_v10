import { assertSchedule } from "../src/services/planning.js";
import { workPeriods } from "../src/services/statistics.js";
import test from "node:test";
import assert from "node:assert/strict";
import { makeDraftContext } from "../src/services/years.js";
import {
  calendarData,
  readConfigs,
  workflowConfig,
  policyData,
  defaults,
} from "../src/services/catalog.js";
import { validateCell } from "../src/repositories/registrations.js";
import { liveRoster, boardChecks, monthlyTotals } from "../src/services/operations.js";
import { buildReport } from "../src/services/reports.js";

test("V8 workflow definitions validate and reject invalid orders and fractional workers", () => {
  const config = readConfigs([]);
  assert.equal(Object.keys(config.workflows).length, 5);
  const input = config.workflows.annual.defaults;
  assert.throws(() => workflowConfig("annual", { ...input, order: ["EXCESS"] }));
  assert.throws(() =>
    workflowConfig("annual", {
      ...input,
      order: [...input.order, ...input.order],
    }),
  );
  assert.throws(() =>
    workflowConfig("annual", {
      ...input,
      parameters: { ...input.parameters, workers: 1.5 },
    }),
  );
});

test("Only declared holidays can be core days, with valid annual limits", () => {
  const ctx = makeDraftContext(2096);
  const day = "2096-02-29";
  const entry = {
    generation: 0,
    holidays: [{ day, name: " Test " }],
    core_days: [day, day],
    rules: {
      max_consecutive_nights: 2,
      max_consecutive_shift_days: 4,
      min_rest_hours: 8.5,
    },
  };
  const value = calendarData(ctx, entry);
  assert.deepEqual(value.core, [day]);
  assert.equal(value.ctx.holidays[day], "Test");
  assert.deepEqual(ctx.holidays, {});
  assert.throws(() =>
    calendarData(ctx, {
      ...entry,
      holidays: entry.holidays.concat(entry.holidays),
    }),
  );
  assert.throws(() => calendarData(ctx, { ...entry, core_days: ["2096-01-01"] }));
  assert.throws(() =>
    calendarData(ctx, {
      ...entry,
      rules: { ...entry.rules, min_rest_hours: 7 },
    }),
  );
});

test("Retired manual goals cannot be configured or duplicated", () => {
  for (const [key, config] of Object.entries(readConfigs([]).workflows)) {
    for (const id of ["ANNOUNCED_KEEP", "PREFERENCES"]) {
      assert.ok(!config.available.some((item) => item.id === id));
      for (const order of [[id], [id, id]]) {
        assert.throws(() => workflowConfig(key, { ...config.defaults, order }));
      }
    }
  }
});

test("Physical start on preceding evening, midnight and LOCK protection use UTC+7", () => {
  const day = "2096-02-02";
  const rules = {
    shift_hours: {
      1: {
        start: "22:00",
        start_day_offset: -1,
        end: "06:00",
        end_day_offset: 0,
      },
    },
  };
  const start = Date.parse("2096-02-01T15:00:00Z");
  assert.doesNotThrow(() => validateCell(day, "1", "BKD", rules, null, start - 1));
  assert.throws(() => validateCell(day, "1", "BKD", rules, null, start));
  assert.throws(() => validateCell(day, "OFF", "CT", rules, null, start + 7200000));
  assert.throws(() => validateCell(day, "OFF", "BKD", rules, { code: "OFF" }, start));
});

test("Operating rules reject invalid numbers and preserve warnings at month boundary", () => {
  const p = {
    official: defaults,
    proposed: defaults,
    revision: 1,
  };
  assert.throws(() => policyData({ ...p, official: { ...defaults, partners: 0 } }));
  const date = "2096-03-01";
  const days = [
    {
      date,
      leader_ids: [],
      staffing: [1, 2, 3].map(() => ({ exact: 1, leaders: 1 })),
    },
  ];
  const checks = boardChecks(days, { [date]: { 1: "1,3" } }, { ...defaults, leader: "off" }, null, null);
  assert.equal(checks.issues[0].level, "warn");
  assert.equal(checks.issues[1].shift, 2);
  assert.equal(checks.issues.length, 2);
  assert.deepEqual(
    boardChecks(
      days,
      { [date]: { 1: "1,3" } },
      { ...defaults, leader: "off" },
      checks.previous,
      checks.following,
    ),
    checks,
  );
});

test("rest_3_1 detects afternoon-to-night transitions across days and month boundaries", () => {
  const days = ["2096-04-01", "2096-04-02"].map((d) => ({
    date: d,
    leader_ids: [1, 2, 3],
    staffing: [1, 2, 3].map(() => ({ minimum: 0, exact: null, leaders: 0 })),
  }));
  const rules = { ...defaults, overlap: "off", leader: "off", staffing: "off" };
  const roster = {
    "2096-04-01": { 1: "1", 2: "3", 3: "1,3" },
    "2096-04-02": { 1: "2", 2: "1,3", 3: "1" },
  };
  const checks = boardChecks(
    days,
    roster,
    rules,
    { 1: "3", 2: "2", 3: "OFF" },
    { 1: "OFF", 2: "1", 3: "2" },
    { 1: "An", 2: "Bình", 3: "Chi" },
  );
  assert.deepEqual(
    checks.issues.map((i) => ({
      day: i.day,
      shift: i.shift,
      rule: i.rule,
      level: i.level,
      message: i.message,
    })),
    [
      { day: "2096-04-01", shift: 1, rule: "rest_3_1", level: "block", message: "Ca 3 sang ca 1: An." },
      {
        day: "2096-04-02",
        shift: 1,
        rule: "rest_3_1",
        level: "block",
        message: "Ca 3 sang ca 1: Bình, Chi.",
      },
      { day: "2096-04-03", shift: 1, rule: "rest_3_1", level: "block", message: "Ca 3 sang ca 1: Bình." },
    ],
  );
  assert.equal(
    boardChecks(days, roster, { ...rules, rest_3_1: "warn" }, { 1: "3" }, null).issues[0].level,
    "warn",
  );
  assert.equal(boardChecks(days, roster, { ...rules, rest_3_1: "off" }, { 1: "3" }, null).issues.length, 0);
});

test("Report groups consecutive equal notes, applies manual overrides and keeps code filter local to details", () => {
  const base = {
    "2096-01-01": { 1: "CT" },
    "2096-01-02": { 1: "CT" },
    "2096-01-03": { 1: "CT" },
    "2096-01-04": { 1: "DT" },
  };
  const delta = { _notes: { "2096-01-03:1": "Manual" } };
  assert.throws(() => liveRoster(base, { "2096-01-01": { 2: "CT" } }, []));
  const report = buildReport(
    {
      row: { year: 2096 },
      names: { 1: "Test" },
      staff: {},
      registrations: [],
      published: [
        {
          month: "2096-01",
          schedule_json: JSON.stringify(base),
          official_changes_json: JSON.stringify(delta),
        },
      ],
    },
    { annual: [], past: [], future: [] },
    new URLSearchParams("code=CT"),
  );
  assert.equal(report.totals.total, 4);
  assert.equal(report.totals.ct_runs, 2);
  assert.equal(report.details.length, 2);
  assert.equal(report.details[0].days, 2);
});

test("Work periods split official duties, holidays, confirmed OT and manual quotas at midnight", () => {
  const days = ["2027-01-01", "2027-01-02", "2027-01-04", "2027-01-05"];
  const byDay = fn => Object.fromEntries(days.map((d,i) => [d,fn(i)]));
  const data = {
    row: { current_revision_id: 1 }, names: {}, published: [{month:"2027-01"}],
    schedule: byDay(i => ({1:["1,3","OFF","P","2"][i]})),
    staff: byDay(() => ({1:{role:"SHIFT"}})),
    ctx: { days, holidays: {[days[0]]:true}, standard_work: {"2027-01":{1:5}},
      overtime_entries: days.map((day,i) => ({day, employee_id:1, minutes:30, status:i===0?"DRAFT":"CONFIRMED"})) },
  };
  const {past:[p],future:[f],annual:[a]} = workPeriods(data,days[3]);
  assert.deepEqual([p.basic_work,p.holiday_work,p.counts.P,p.shift_ot_minutes,p.task_ot_minutes,p.standard_work],[3,2,1,75,60,1]);
  assert.deepEqual([f.basic_work,f.shift_ot_minutes,f.task_ot_minutes,f.standard_work],[1,30,30,4]);
  for (const k of ["basic_work","standard_work","shift_ot_minutes","task_ot_minutes","q"]) assert.equal(a[k],p[k]+f[k]);
  assert.deepEqual(workPeriods(data,days[0]).past,[]);
  assert.deepEqual(workPeriods(data,"2028-01-01").future,[]);
  data.ctx.standard_work["2027-01"][1] = 0;
  assert.equal(workPeriods(data,days[3]).future[0].standard_work,0);
  data.published = [];
  const partial = workPeriods(data,days[3]);
  assert.deepEqual(partial.missing,["2027-01"]);
  assert.deepEqual(partial.past,[]);
  assert.equal(partial.annual[0].quota_complete,false);
  assert.deepEqual(partial.annual,[{...partial.future[0],quota_complete:false}]);
});

test("Work periods count official self-swaps by actor, exclude admin-for-others and undone swaps", () => {
  const days = ["2027-01-01", "2027-01-02", "2027-01-05"];
  const byDay = (fn) => Object.fromEntries(days.map((d, i) => [d, fn(i)]));
  const data = {
    row: { current_revision_id: 1 },
    names: { 1: "A", 2: "B", 3: "Admin" },
    published: [{ month: "2027-01" }],
    schedule: byDay(() => ({ 1: "1", 2: "2", 3: "3" })),
    staff: byDay(() => ({ 1: { role: "SHIFT" }, 2: { role: "SHIFT" }, 3: { role: "SHIFT" } })),
    ctx: { days, holidays: {}, standard_work: { "2027-01": { 1: 3, 2: 3, 3: 3 } }, overtime_entries: [] },
    swapEvents: [
      // Employee 1 swaps between 2 and 3 (even without 1 in changes) -> +1 for 1 in past
      { month: "2027-01", action: "Đổi ca", actor_id: 1, actor_role: "employee", changes: JSON.stringify({ changes: [{ day: "2027-01-01", employee_id: 2 }, { day: "2027-01-01", employee_id: 3 }] }) },
      // Admin 3 swaps 1 and 2 (admin not involved) -> 0
      { month: "2027-01", action: "Đổi ca", actor_id: 3, actor_role: "admin", changes: JSON.stringify({ changes: [{ day: "2027-01-02", employee_id: 1 }, { day: "2027-01-02", employee_id: 2 }] }) },
      // Admin 3 swaps own shift on future day -> +1 for 3 in future
      { month: "2027-01", action: "Đổi ca", actor_id: 3, actor_role: "admin", changes: JSON.stringify({ changes: [{ day: "2027-01-05", employee_id: 3 }, { day: "2027-01-05", employee_id: 2 }] }) },
      // Manual edit then undo -> undoes Sửa lịch, preserves Admin 3's swap
      { month: "2027-01", action: "Sửa lịch", actor_id: 3, actor_role: "admin", changes: "[]" },
      { month: "2027-01", action: "Hoàn tác", actor_id: 3, actor_role: "admin", changes: "[]" },
      // Employee 2 swaps then undone -> 0 for 2
      { month: "2027-01", action: "Đổi ca", actor_id: 2, actor_role: "employee", changes: JSON.stringify({ changes: [{ day: "2027-01-05", employee_id: 2 }, { day: "2027-01-05", employee_id: 1 }] }) },
      { month: "2027-01", action: "Hoàn tác", actor_id: 3, actor_role: "admin", changes: "[]" },
    ],
  };
  const { past, future, annual } = workPeriods(data, "2027-01-05");
  const get = (rows, id) => rows.find((r) => r.employee_id === id).swap_count;
  assert.deepEqual([get(past, 1), get(past, 2), get(past, 3)], [1, 0, 0]);
  assert.deepEqual([get(future, 1), get(future, 2), get(future, 3)], [0, 0, 1]);
  assert.deepEqual([get(annual, 1), get(annual, 2), get(annual, 3)], [1, 0, 1]);
});

test("Official swaps count once per confirmation until the actor's shifts return to publication", () => {
  const month = "2027-01";
  const days = ["2027-01-01", "2027-01-02", "2027-01-03"];
  const [first, second, third] = days;
  const byDay = (fn) => Object.fromEntries(days.map(day => [day, fn()]));
  const base = byDay(() => ({ 1: "1", 2: "2", 3: "3" }));
  const data = {
    row: { current_revision_id: 1 },
    names: { 1: "A", 2: "B", 3: "C" },
    published: [{ month, schedule_json: JSON.stringify(base) }],
    schedule: structuredClone(base),
    staff: byDay(() => ({ 1: { role: "SHIFT" }, 2: { role: "SHIFT" }, 3: { role: "SHIFT" } })),
    ctx: { days, holidays: {}, standard_work: { [month]: { 1: 3, 2: 3, 3: 3 } }, overtime_entries: [] },
    swapEvents: [],
  };
  function change(actor_id, updates, action = "Đổi ca") {
    const changes = updates.map(([day, employee_id, code]) => {
      const old = data.schedule[day][employee_id];
      data.schedule[day][employee_id] = code;
      return { day, employee_id, old, code };
    });
    data.swapEvents.push({ month, actor_id, action, changes: JSON.stringify({ changes }) });
  }
  const pair = (day, a, b) => [[day, 1, a], [day, 2, b]];
  const counts = (period = "annual") => workPeriods(data, second, 1)[period].map(r => r.swap_count);

  change(1, days.flatMap(day => pair(day, "2", "1")), "Đổi ca đã xác nhận");
  assert.deepEqual(counts(), [1, 0, 0]);
  change(1, pair(first, "1", "2"));
  assert.deepEqual(counts(), [1, 0, 0]);
  assert.deepEqual(counts("past"), [0, 0, 0]);
  assert.deepEqual(counts("future"), [1, 0, 0]);
  change(2, [second, third].flatMap(day => pair(day, "1", "2")));
  assert.deepEqual(counts(), [0, 0, 0]);
  change(2, [second, third].flatMap(day => pair(day, "2", "1")), "Hoàn tác");
  assert.deepEqual(counts(), [1, 0, 0]);

  // A new swap on the restored day stays independent of the earlier batch.
  change(1, [...pair(second, "1", "2"), ...pair(third, "1", "2"), ...pair(first, "2", "1")]);
  assert.deepEqual(counts(), [1, 0, 0]);
  change(1, [[first, 1, "3"], [first, 3, "2"]]);
  assert.deepEqual(counts(), [2, 0, 0]);
  change(1, pair(first, "1", "3"));
  assert.deepEqual(counts(), [0, 0, 0]);
  change(1, pair(first, "3", "1"));
  assert.deepEqual(counts(), [1, 0, 0]);
  change(3, pair(first, "1", "3"), "Sửa lịch");
  assert.deepEqual(counts(), [0, 0, 0]);
});

test("Leadership duty counts once for every role, without shift OT or holiday duty", () => {
  const day = "2027-01-01", month = "2027-01";
  const schedule = { [day]: { 1:"LD", 2:"LD", 3:"LD" } };
  const holidays = { [day]:true };
  const data = {
    row:{current_revision_id:1}, names:{}, published:[{month}], schedule,
    staff:{[day]:{1:{role:"SHIFT"},2:{role:"ADMIN"},3:{role:"OTHER"}}},
    ctx:{days:[day],holidays,standard_work:{[month]:{1:1,2:1}},
      months:{[month]:{standard_work:1}},overtime_entries:[]},
  };
  const totals = workPeriods(data,"2027-01-02");
  assert.equal(totals.past.length,3);
  for (const row of [...monthlyTotals(schedule,[{id:1},{id:2},{id:3}],holidays), ...totals.past, ...totals.annual]) {
    assert.deepEqual([row.basic_work,row.counts.LD,row.counts.T ?? 0,row.holiday_work],[1,1,0,0]);
    assert.equal(row.shift_ot_minutes ?? 0,0);
  }
});

test("Work periods filter by month without leaking other months", () => {
  const days = ["2027-01-04", "2027-01-05", "2027-02-01", "2027-02-02"];
  const byDay = (fn) => Object.fromEntries(days.map((d) => [d, fn(d)]));
  const data = {
    row: { year: 2027, current_revision_id: 1 },
    names: { 1: "A" },
    published: [{ month: "2027-02" }],
    schedule: byDay((d) => ({ 1: d.startsWith("2027-01") ? "1" : "2" })),
    staff: byDay(() => ({ 1: { role: "SHIFT" } })),
    ctx: {
      days,
      holidays: {},
      standard_work: { "2027-01": { 1: 20 }, "2027-02": { 1: 18 } },
      overtime_entries: [
        { day: "2027-01-04", employee_id: 1, minutes: 60, status: "CONFIRMED" },
        { day: "2027-02-01", employee_id: 1, minutes: 120, status: "CONFIRMED" },
      ],
    },
    swapEvents: [
      { month: "2027-01", action: "Đổi ca", actor_id: 1, actor_role: "employee", changes: JSON.stringify({ changes: [{ day: "2027-01-04", employee_id: 1 }] }) },
      { month: "2027-02", action: "Đổi ca", actor_id: 1, actor_role: "employee", changes: JSON.stringify({ changes: [{ day: "2027-02-02", employee_id: 1 }] }) },
    ],
  };
  const feb = workPeriods(data, "2027-01-10", "02");
  assert.deepEqual(feb.missing, []);
  assert.deepEqual(feb.past, []);
  assert.equal(feb.annual.length, 1);
  assert.deepEqual(
    [feb.annual[0].basic_work, feb.annual[0].standard_work, feb.annual[0].shift_ot_minutes, feb.annual[0].task_ot_minutes, feb.annual[0].swap_count],
    [2, 18, 60, 120, 1],
  );
  const jan = workPeriods(data, "2027-01-10", "01");
  assert.deepEqual(jan.missing, ["2027-01"]);
  assert.deepEqual(jan.past, []);
});

test("SHIFT T needs an approved fixed day, counts once, and cannot be added after midnight", () => {
  const day="2027-03-19", row={1:"T",2:"T"};
  const ctx={days:[day],staff:{[day]:{1:{role:"SHIFT"},2:{role:"ADMIN"}}},requests:[]};
  assert.throws(()=>assertSchedule(ctx,{[day]:row}));
  const request={day,employee_id:1,kind:"FIXED",code:"T",status:"PENDING"};
  ctx.requests.push(request);
  assert.throws(()=>assertSchedule(ctx,{[day]:row}));
  request.status="APPROVED";
  assertSchedule(ctx,{[day]:row});
  assert.equal(monthlyTotals({[day]:row},[{id:1}],{})[0].basic_work,1);
  const midnight=Date.parse(day+"T00:00:00+07:00");
  validateCell(day,"OFF","T",{},null,midnight-1);
  assert.throws(()=>validateCell(day,"OFF","T",{},null,midnight));
});
