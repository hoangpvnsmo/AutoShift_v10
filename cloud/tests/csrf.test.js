import test from "node:test";
import assert from "node:assert/strict";

import {
  createCsrfToken,
  verifyWriteRequest
} from "../src/auth/csrf.js";

const env = {
  CSRF_SECRET: "synthetic-test-secret"
};

const origin = "https://autoshift.example.com";

function makeRequest(csrf, source = origin, jwt = "test-jwt") {
  return new Request(`${origin}/api/years`, {
    method: "POST",
    headers: {
      "Origin": source,
      "Cf-Access-Jwt-Assertion": jwt,
      "X-CSRF-Token": csrf
    }
  });
}

test("Accept valid CSRF token", async () => {
  const csrf = await createCsrfToken(makeRequest(""), env);

  assert.equal(
    await verifyWriteRequest(makeRequest(csrf), env),
    true
  );
});

test("Reject missing CSRF token", async () => {
  assert.equal(
    await verifyWriteRequest(makeRequest(""), env),
    false
  );
});

test("Reject invalid CSRF token", async () => {
  assert.equal(
    await verifyWriteRequest(
      makeRequest("0".repeat(64)), env
    ),
    false
  );
});

test("Reject cross-origin request", async () => {
  const csrf = await createCsrfToken(makeRequest(""), env);

  assert.equal(
    await verifyWriteRequest(
      makeRequest(csrf, "https://other.example.com"),
      env
    ),
    false
  );
});

test("Reject token from another session", async () => {
  const csrf = await createCsrfToken(makeRequest(""), env);

  assert.equal(
    await verifyWriteRequest(
      makeRequest(csrf, origin, "another-jwt"),
      env
    ),
    false
  );
});