import test from "node:test";
import assert from "node:assert/strict";
import { getPlatformProxy } from "wrangler";

import {
  createYearContext,
  readYearContext,
  replaceYearContext,
} from "../src/repositories/context.js";

function makeContext() {
  const days = Array.from({ length: 366 }, (_, i) =>
    new Date(Date.UTC(2028, 0, i + 1)).toISOString().slice(0, 10),
  );

  return {
    start: days[0],
    end: days.at(-1),
    days,

    employees: {
      1: "Test A",
    },

    staff: Object.fromEntries(
      days.map((day) => [day, { 1: { role: "SHIFT" } }]),
    ),

    demands: Object.fromEntries(days.map((day) => [day, { 1: {} }])),

    warnings: [],
  };
}

test("D1 context storage and generation", async (t) => {
  const platform = await getPlatformProxy({
    configPath: "./wrangler.json",
    persist: false,
    remoteBindings: false,
  });

  t.after(() => platform.dispose());

  const db = platform.env.DB;

  // Temporary test schema
  await db.batch([
    db.prepare(`
      CREATE TABLE years (
        year INTEGER PRIMARY KEY,
        context_json TEXT NOT NULL,
        base_revision_id INTEGER,
        current_revision_id INTEGER,
        generation INTEGER NOT NULL DEFAULT 0,
        demo INTEGER NOT NULL DEFAULT 0
      )
    `),

    db.prepare(`
      CREATE TABLE year_context_days (
        year INTEGER NOT NULL
          REFERENCES years(year) ON DELETE CASCADE,
        day TEXT NOT NULL,
        staff_json TEXT NOT NULL,
        demands_json TEXT NOT NULL,
        PRIMARY KEY (year, day)
      )
    `),
  ]);
  await db
    .prepare(
      `
  CREATE TABLE events (
    id INTEGER PRIMARY KEY,
    created_at TEXT NOT NULL,
    actor TEXT NOT NULL,
    actor_user_id INTEGER,
    action TEXT NOT NULL,
    month TEXT,
    detail TEXT NOT NULL
  )
`,
    )
    .run();

  const actor = {
    id: 1,
    username: "test-admin",
  };
  const original = makeContext();

  // Test creation and reading
  await createYearContext(db, 2028, original, actor);

  const first = await readYearContext(db, 2028);

  assert.equal(first.generation, 0);
  assert.deepEqual(first.context, original);

  // Reject duplicate year
  await assert.rejects(createYearContext(db, 2028, original, actor));
  const audit = await db
    .prepare(
      `
  SELECT COUNT(*) AS total
  FROM events
  WHERE actor_user_id = 1
`,
    )
    .first();

  assert.equal(audit.total, 1);

  // Test valid update
  const modified = structuredClone(original);

  modified.staff["2028-01-01"][1].role = "INACTIVE";

  const updated = await replaceYearContext(db, 2028, 0, modified);

  assert.equal(updated.generation, 1);

  // Reject outdated generation
  const conflict = await replaceYearContext(db, 2028, 0, original);

  assert.equal(conflict, null);

  const saved = await readYearContext(db, 2028);

  assert.equal(saved.generation, 1);
  assert.deepEqual(saved.context, modified);

  // Force a failure at the end of a batch
  await db
    .prepare(
      `
    CREATE TRIGGER test_failure
    BEFORE UPDATE ON year_context_days
    WHEN NEW.day = '2028-12-31'
    BEGIN
      SELECT RAISE(ABORT, 'Forced test failure');
    END
  `,
    )
    .run();

  const failed = structuredClone(modified);

  failed.staff["2028-01-01"][1].role = "SHIFT";
  failed.staff["2028-12-31"][1].role = "INACTIVE";

  await assert.rejects(replaceYearContext(db, 2028, 1, failed));

  // Verify complete rollback
  const final = await readYearContext(db, 2028);

  assert.equal(final.generation, 1);
  assert.deepEqual(final.context, modified);
});
