import test from "node:test";
import assert from "node:assert/strict";

import { parseNewPerson } from "../src/services/personnel.js";

const person = {
  employee_id: 1,
  name: "Test A",
  email: "",
  job_title: "",
  notify_all_swaps: false,
  role: "SHIFT",
  leader: true,
  can_night: true,
  can_morning: true,
  can_afternoon: true,
  admin_support: false,
  admin_holiday_support: false,
  effective_from: "2099-03-01"
};

test("Accept valid personnel", () => {
  const result = parseNewPerson(2099, person);

  assert.equal(result.employee_id, 1);
  assert.equal(result.role, "SHIFT");
});

test("Reject invalid employee ID", () => {
  assert.throws(() =>
    parseNewPerson(2099, {
      ...person,
      employee_id: 0
    })
  );
});

test("Reject invalid effective date", () => {
  assert.throws(() =>
    parseNewPerson(2099, {
      ...person,
      effective_from: "2099-03-15"
    })
  );
});

test("Inactive personnel cannot work shifts", () => {
  const result = parseNewPerson(2099, {
    ...person,
    role: "INACTIVE"
  });

  assert.equal(result.leader, false);
  assert.equal(result.can_night, false);
  assert.equal(result.can_morning, false);
  assert.equal(result.can_afternoon, false);
});

test("Notification requires email", () => {
  assert.throws(() =>
    parseNewPerson(2099, {
      ...person,
      notify_all_swaps: true
    })
  );
});