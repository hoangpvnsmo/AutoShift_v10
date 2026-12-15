
import test from "node:test";
import assert from "node:assert/strict";

import {
  splitContext,
  mergeContext
} from "../src/repositories/context.js";

const day = "2027-01-01";

// Synthetic data for unit testing only
const context = {
  start: day,
  end: day,
  days: [day],

  employees: {
    1: "Test A"
  },

  staff: {
    [day]: {
      1: {
        role: "SHIFT"
      }
    }
  },

  demands: {
    [day]: {
      1: {}
    }
  },

  boundary_staff: {
    "2026-12-31": {}
  },

  warnings: []
};

test("Split and merge preserve data", () => {
  const original = structuredClone(context);

  const { baseJson, rows } =
    splitContext(context);

  const restored =
    mergeContext(baseJson, rows);

  assert.deepEqual(restored, original);
  assert.deepEqual(context, original);

  assert.equal(
    Object.hasOwn(JSON.parse(baseJson), "staff"),
    false
  );

  assert.equal(
    Object.hasOwn(JSON.parse(baseJson), "demands"),
    false
  );
});

test("Reject missing daily data", () => {
  const { baseJson } = splitContext(context);

  assert.throws(() =>
    mergeContext(baseJson, [])
  );
});

test("Reject duplicate daily data", () => {
  const { baseJson, rows } =
    splitContext(context);

  assert.throws(() =>
    mergeContext(baseJson, [...rows, ...rows])
  );
});
