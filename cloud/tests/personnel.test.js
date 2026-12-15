import test from "node:test";
import assert from "node:assert/strict";

import {
  formatPersonnel
} from "../src/repositories/personnel.js";

const data = {
  employees: {
    1: "Test A"
  },

  staff: {
    1: {
      role: "SHIFT",
      leader: true,
      can_night: true
    }
  },

  profiles: [
    {
      employee_id: 1,
      name: "Test A",
      email: "test@example.com",
      job_title: "Test",
      notify_all_swaps: 1,
      standalone: 0
    },
    {
      employee_id: 2,
      name: "Test B",
      standalone: 1
    }
  ],

  changes: [],

  accounts: [
    {
      id: 1,
      username: "test-admin",
      role: "admin"
    }
  ]
};

test("Admin can read personnel contacts", () => {
  const result = formatPersonnel(data, true);

  assert.equal(result.people.length, 2);
  assert.equal(
    result.people[0].email,
    "test@example.com"
  );
  assert.equal(result.accounts.length, 1);
});

test("Employee cannot read private contacts", () => {
  const result = formatPersonnel(data, false);

  assert.equal(
    Object.hasOwn(result.people[0], "email"),
    false
  );

  assert.equal(
    Object.hasOwn(result.people[0], "notify_all_swaps"),
    false
  );

  assert.deepEqual(result.accounts, []);
});

test("Standalone personnel remain visible", () => {
  const result = formatPersonnel(data, true);

  assert.equal(result.people[1].id, 2);
  assert.equal(result.people[1].role, "INACTIVE");
  assert.equal(result.people[1].standalone, true);
});

test("Empty year returns empty personnel", () => {
  const result = formatPersonnel({
    employees: {},
    staff: {},
    profiles: [],
    changes: [],
    accounts: []
  }, false);

  assert.deepEqual(result, {
    people: [],
    pending: [],
    accounts: []
  });
});