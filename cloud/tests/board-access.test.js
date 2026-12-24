import { publishFirst } from "./isolated-site.js";
import { displayNames } from "../src/auth/users.js";
import test from "node:test";
import assert from "node:assert/strict";
import { isolatedSite } from "./isolated-site.js";
import { defaults } from "../src/services/catalog.js";
import { monthVersion } from "../src/repositories/year-data.js";

test("Official employee edits require a linked account and respect checks without counterparty approval", async (t) => {
  const { db, client } = await isolatedSite(t);
  const admin = await client("admin");
  const month = "2027-03",
    day = month + "-15";
  const path = "/operations/" + month,
    edit = path + "/official/edit";
  const board = () => admin(path + "/official");
  const schedule = Object.fromEntries(
    Array.from({ length: 31 }, (_, i) => [
      month + "-" + String(i + 1).padStart(2, "0"),
      { 1: "1", 2: "2", 3: "3", 4: "OFF" },
    ]),
  );
  const { insert, digest } = await monthVersion(db, month, schedule, "test");
  await db.batch([
    insert,
    db.prepare("UPDATE years SET demo=0 WHERE year=2027"),
    db
      .prepare(
        `INSERT INTO operation_months(month,proposal,proposal_baseline,applied_generation)
      SELECT month,id,id,0 FROM month_versions WHERE digest=?`,
      )
      .bind(digest),
  ]);
  const rules = { ...defaults, leaders: 0, headcount: 1, overlap: "warn" };
  await admin("/operations/policy", {revision: 0, proposed: rules, official: rules}, 200, "PUT");
  // Legacy settings and pending swaps must neither block publication nor be applied.
  await db.batch([
    db.prepare("UPDATE web_meta SET value=json_set(value,'$.confirm_swaps',json('true')) WHERE key='operating_policy'"),
    db.prepare("INSERT INTO operation_requests(month,channel,revision,actor,stamp,changes,waiting) VALUES(?,'proposed',0,'test','test','[]','[2]')").bind(month),
  ]);
  await admin(path + "/publish", {
    revision: await publishFirst(admin, path, (await admin(path + "/proposed")).revision),
    accept: true,
  });
  const pairs = [
    [
      { day, employee_id: 2 },
      { day, employee_id: 3 },
    ],
  ];
  const cells = [{ day, employee_id: 4, code: "BKD" }];
  const initial = await board();
  assert.equal(initial.demo, false);
  const swap = { revision: initial.revision, pairs, accept: true };
  await (
    await client("employee")
  )(edit, swap, 403);
  await db.batch([
    db.prepare(
      "UPDATE users SET access_email='unlinked@example.invalid' WHERE username='employee'",
    ),
    db.prepare(`INSERT INTO users(username,name,access_email,role,employee_id)
      SELECT 'linked',name,'employee@example.invalid','employee',employee_id FROM employees WHERE employee_id=1`),
  ]);
  const employee = await client("employee");
  const clock = t.mock.method(Date, "now", () =>
    Date.parse("2027-03-16T01:00:00Z"),
  );
  await employee(edit, swap, 403);
  await employee(edit, { revision: swap.revision, cells }, 403);
  clock.mock.restore();
  t.mock.method(Date, "now", () => Date.parse("2027-03-15T01:00:00Z"));
  await employee(edit, swap);
  const after = await board();
  assert.equal(after.schedule[day][2], "3");
  assert.equal(after.schedule[day][3], "2");
  const change = { revision: after.revision, cells, accept: true };
  await employee(
    edit,
    { ...change, cells: [...cells, { day, employee_id: 2, code: "OFF" }] },
    403,
  );
  await employee(
    edit,
    { revision: after.revision, undo: after.history[0].id },
    403,
  );
  await employee(
    edit,
    { ...change, cells: [{ day, employee_id: 2, code: "BKD" }] },
    400,
  );
  await employee(edit, change);
  const updated = await board();
  assert.equal(updated.schedule[day][4], "BKD");
  const linked = await db.prepare("SELECT name FROM users WHERE username='linked'").first();
  assert.equal(updated.history[0].actor, linked.name);
  assert.equal(updated.changed[day + ":4"].actor, linked.name);
  assert.equal(after.changed[day + ":2"].actor, linked.name);
  assert.equal((await db.prepare("SELECT actor FROM operation_events ORDER BY id DESC LIMIT 1").first()).actor, "linked");
  const screen = name => employee(path + "/proposed?view=" + name);
  for (const suffix of ["", "?view=first", "?view=optimized"])
    await employee(path + "/proposed" + suffix, undefined, 403);
  const setWindow = (visible, opened, status = 200) => admin("/operations/windows",
    {entries:[{month, visible, opened, open_from:null, deadline:null}]}, status, "PUT");
  await setWindow(false, true, 400);
  await setWindow(false, false);
  await employee(path + "/proposed?view=registration", undefined, 403);
  await admin(path + "/proposed?view=registration");
  assert.deepEqual((await employee(path + "/official")).schedule, updated.schedule);
  const final = await screen("final");
  assert.equal(final.version_id,initial.version_id);
  assert.deepEqual(final.schedule,initial.schedule);
  assert.deepEqual(final.changed,{});
  assert.equal((await screen("second")).version_id,final.version_id);
  assert.ok(!Object.hasOwn(updated, "pending"));
  assert.ok(!Object.hasOwn(updated, "confirm"));
  assert.equal((await db.prepare("SELECT count(*) AS n FROM operation_requests").first()).n, 1);
  await setWindow(true, false);
  assert.equal((await screen("registration")).opened, false);
  await admin(path + "/recall", { revision: (await board()).revision, keep:false });
  const archived = (await board()).archives[0].id;
  const archivedPath = path + "/official?stage_id=" + archived;
  await employee(archivedPath,undefined,403);
  assert.deepEqual((await admin(archivedPath)).schedule,updated.schedule);
  assert.deepEqual((await admin(path + "/proposed?view=final&stage_id=" + archived)).schedule,initial.schedule);
  await admin(path + "/proposed?view=first&stage_id=" + archived,undefined,404);
  const free = await screen("second");
  assert.equal(free.phase,"swap");
  assert.deepEqual(free.schedule,initial.schedule);
  assert.equal((await screen("final")).version_id,null);
  await employee(path + "/proposed/edit", {revision:free.revision,cells},403);
  await admin(path + "/import", {revision:free.revision,month,schedule},409);
  await employee(path + "/proposed/edit", {revision:free.revision,pairs,accept:true});
  const swapped = await screen("second");
  assert.equal(swapped.schedule[day][2],"3");
  assert.equal(swapped.changed[day+":2"].old,"2");
  assert.deepEqual((await admin(path + "/proposed?view=first")).schedule,initial.schedule);
  assert.ok(!Object.hasOwn(swapped,"before"));
  for (const view of ["first", "optimized"])
    await employee(path + "/proposed?view=" + view, undefined, 403);
  await admin(path + "/publish",{revision:swapped.revision,accept:true});
  assert.deepEqual((await screen("second")).schedule,swapped.schedule);
  assert.deepEqual((await screen("final")).schedule,swapped.schedule);
  assert.deepEqual((await screen("final")).changed,{});
  assert.deepEqual((await board()).schedule,swapped.schedule);
  await db
    .prepare("UPDATE users SET role='viewer' WHERE username='linked'")
    .run();
  await (
    await client("employee")
  )(edit, { revision:(await board()).revision, pairs }, 403);
});

test("Response names resolve account IDs and hide unknown IDs", async () => {
  const db = { prepare: () => ({ bind: () => ({
    all: async () => ({ results: [{ username: "linked", name: "Demo" }] }),
  }) }) };
  for (const field of ["actor", "created_by", "updated_by"]) {
    const result = await displayNames(db, [{ [field]: "linked" }, { [field]: "missing" }], field);
    assert.deepEqual(result.map(r => r[field]), ["Demo", "Chưa xác định"]);
  }
});
