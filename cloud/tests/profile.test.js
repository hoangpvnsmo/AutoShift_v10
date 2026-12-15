import test from "node:test";
import assert from "node:assert/strict";

import {
  parseProfile
} from "../src/services/personnel.js";

const profile = {
  name: "Test A",
  email: "",
  job_title: "Dieu do vien",
  notify_all_swaps: false,
  profile_revision: 0
};

test("Accept valid profile", () => {
  assert.deepEqual(parseProfile(profile), profile);
});

test("Reject empty name", () => {
  assert.throws(() =>
    parseProfile({ ...profile, name: "" })
  );
});

test("Reject scheduling fields in profile", () => {
  assert.throws(() =>
    parseProfile({ ...profile, role: "ADMIN" })
  );
});

test("Reject invalid profile revision", () => {
  assert.throws(() =>
    parseProfile({ ...profile, profile_revision: -1 })
  );
});