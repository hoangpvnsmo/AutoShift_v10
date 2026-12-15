import test from "node:test";
import assert from "node:assert/strict";

import {
  parseStaffingChange,
  applyExistingStaffingChange,
  planStaffingEdit,
  planStandaloneStaffingEdit,
} from "../src/services/staffing.js";

import { makeDraftContext } from "../src/services/years.js";

const year = 2099;

const now = new Date("2099-01-01T00:00:00Z");

const data = {
  effective_from: "2099-07-01",
  role: "SHIFT",
  leader: true,
  can_night: false,
  can_morning: true,
  can_afternoon: true,
  admin_support: false,
  admin_holiday_support: false,
};

function makeContext() {
  const ctx = makeDraftContext(year);

  ctx.employees[1] = "Test A";

  for (const day of ctx.days) {
    ctx.staff[day][1] = {
      employee_id: 1,
      role: "SHIFT",
      leader: true,
      can_night: true,
      can_morning: true,
      can_afternoon: true,
      admin_support: false,
      admin_holiday_support: false,
      starts_on: ctx.start,
      ends_before: null,
    };
  }

  for (const month of Object.keys(ctx.months)) {
    ctx.standard_work[month][1] = 20;
  }

  return ctx;
}

function parse(overrides = {}) {
  return parseStaffingChange(year, { ...data, ...overrides }, now);
}

test("Apply only from effective date", () => {
  const original = makeContext();

  const result = applyExistingStaffingChange(original, 1, parse());

  assert.equal(result.changedDays, 184);

  assert.equal(result.context.staff["2099-06-30"][1].can_night, true);

  assert.equal(result.context.staff["2099-07-01"][1].can_night, false);

  assert.equal(result.context.staff["2099-12-31"][1].can_night, false);

  assert.equal(original.staff["2099-07-01"][1].can_night, true);
});

test("Earlier start fills only the gap before the first SHIFT assignment", () => {
  const original = planStandaloneStaffingEdit(
    makeDraftContext(year), 1, "Test A", parse(), false,
  ).context;
  const change = parse({ effective_from: "2099-06-01" });
  const pending = planStaffingEdit(original, 1, change, true);
  assert.equal(pending.schedule, "pending");
  assert.equal(pending.context.staff["2099-06-01"][1], undefined);

  const { context } = planStaffingEdit(original, 1, change, false);
  assert.equal(context.staff["2099-05-31"][1], undefined);
  assert.equal(context.staff["2099-06-01"][1].starts_on, change.effective_from);
  assert.equal(context.staff["2099-06-30"][1].role, "SHIFT");
  assert.equal(context.standard_work["2099-06"][1], context.months["2099-06"].standard_work);
  assert.deepEqual(context.staff["2099-07-01"][1], original.staff["2099-07-01"][1]);
});

test("Inactive clears shift permissions", () => {
  const result = applyExistingStaffingChange(
    makeContext(),
    1,
    parse({ role: "INACTIVE" }),
  );

  const person = result.context.staff["2099-07-01"][1];

  assert.equal(person.role, "INACTIVE");
  assert.equal(person.leader, false);
  assert.equal(person.can_night, false);
  assert.equal(person.can_morning, false);
  assert.equal(person.can_afternoon, false);
  assert.equal(result.context.employees[1], "Test A");
});

test("Admin support is role dependent", () => {
  const shift = parse({
    role: "SHIFT",
    admin_support: true,
  });

  assert.equal(shift.admin_support, false);

  const admin = parse({
    role: "ADMIN",
    admin_support: true,
    admin_holiday_support: true,
  });

  assert.equal(admin.admin_support, true);
  assert.equal(admin.admin_holiday_support, true);
});

test("Reject invalid scheduling changes", () => {
  assert.throws(() => parse({ effective_from: "2099-07-15" }));

  assert.throws(() => parse({ role: "UNKNOWN" }));

  assert.throws(() => parse({ can_night: "false" }));

  assert.throws(() => parse({ name: "Changed name" }));

  assert.throws(() =>
    parseStaffingChange(year, data, new Date("2099-08-01T00:00:00Z")),
  );
});

test("Preserve existing monthly quota", () => {
  const ctx = makeContext();

  ctx.months["2099-07"].standard_work = 19;
  delete ctx.standard_work["2099-07"][1];

  const result = applyExistingStaffingChange(ctx, 1, parse());

  assert.equal(result.context.standard_work["2099-07"][1], 19);

  assert.equal(result.context.standard_work["2099-08"][1], 20);
});

test("Reject unknown or incomplete personnel", () => {
  const ctx = makeContext();

  assert.throws(() => applyExistingStaffingChange(ctx, 2, parse()));

  delete ctx.staff["2099-08-01"][1];

  assert.throws(() => applyExistingStaffingChange(ctx, 1, parse()));
});

test("Unchanged permissions need no update", () => {
  const result = applyExistingStaffingChange(
    makeContext(),
    1,
    parse({ can_night: true }),
  );

  assert.equal(result.changedDays, 0);
  assert.equal(result.changed, false);
});
test("Profile-only edit preserves context", () => {
  const ctx = makeContext();

  const result = planStaffingEdit(ctx, 1, null, false);

  assert.equal(result.schedule, "unchanged");
  assert.deepEqual(result.context, ctx);
});

test("Apply staffing change before Annual", () => {
  const ctx = makeContext();

  const result = planStaffingEdit(ctx, 1, parse(), false);

  assert.equal(result.schedule, "applied");

  assert.equal(result.context.staff["2099-07-01"][1].can_night, false);
});

test("Keep staffing change pending after Annual", () => {
  const ctx = makeContext();

  const result = planStaffingEdit(ctx, 1, parse(), true);

  assert.equal(result.schedule, "pending");
  assert.deepEqual(result.context, ctx);
  assert.equal(result.change.employee_id, 1);
  assert.equal(result.change.can_night, false);
});

test("Same permissions need no scheduling change", () => {
  const result = planStaffingEdit(
    makeContext(),
    1,
    parse({ can_night: true }),
    true,
  );

  assert.equal(result.schedule, "unchanged");
});
test("Standalone to SHIFT", () => {
  const ctx = makeContext();

  const result = planStandaloneStaffingEdit(ctx, 2, "Test B", parse(), false);

  assert.equal(result.schedule, "applied");
  assert.equal(result.context.employees[2], "Test B");

  assert.equal(result.context.staff["2099-06-30"][2], undefined);

  assert.equal(result.context.staff["2099-07-01"][2].role, "SHIFT");

  assert.equal(ctx.employees[2], undefined);
});

test("Standalone to ADMIN", () => {
  const result = planStandaloneStaffingEdit(
    makeContext(),
    2,
    "Test B",
    parse({
      role: "ADMIN",
      admin_support: true,
    }),
    false,
  );

  assert.equal(result.schedule, "applied");

  assert.equal(result.context.staff["2099-06-30"][2].role, "INACTIVE");

  assert.equal(result.context.staff["2099-07-01"][2].role, "ADMIN");

  assert.equal(result.context.staff["2099-07-01"][2].admin_support, true);
});

test("Standalone waits for Replan after Annual", () => {
  const ctx = makeContext();

  const result = planStandaloneStaffingEdit(ctx, 2, "Test B", parse(), true);

  assert.equal(result.schedule, "pending");
  assert.deepEqual(result.context, ctx);
  assert.equal(result.change.name, "Test B");
  assert.equal(result.change.employee_id, 2);
});

test("Standalone remains independent", () => {
  const ctx = makeContext();

  const result = planStandaloneStaffingEdit(
    ctx,
    2,
    "Test B",
    parse({ role: "INACTIVE" }),
    false,
  );

  assert.equal(result.schedule, "unchanged");
  assert.deepEqual(result.context, ctx);
});
