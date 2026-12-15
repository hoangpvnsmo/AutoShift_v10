import test from "node:test";
import assert from "node:assert/strict";

import {
  makeDraftContext
} from "../src/services/years.js";

test("Create normal year", () => {
  const ctx = makeDraftContext(2027);

  assert.equal(ctx.days.length, 365);
  assert.equal(ctx.start, "2027-01-01");
  assert.equal(ctx.end, "2027-12-31");
  assert.equal(Object.keys(ctx.months).length, 12);
  assert.equal(Object.keys(ctx.staff).length, 365);
  assert.equal(Object.keys(ctx.demands).length, 365);

  assert.deepEqual(ctx.employees, {});
  assert.deepEqual(ctx.staff[ctx.start], {});

  assert.equal(
    ctx.boundary_sources["2026-12-31"],
    "MISSING"
  );
});

test("Create leap year", () => {
  const ctx = makeDraftContext(2028);

  assert.equal(ctx.days.length, 366);
  assert.ok(ctx.days.includes("2028-02-29"));
});

test("Reject invalid year", () => {
  assert.throws(() => makeDraftContext(1999));
  assert.throws(() => makeDraftContext(2101));
  assert.throws(() => makeDraftContext("2027"));
  assert.throws(() => makeDraftContext(2027.5));
});