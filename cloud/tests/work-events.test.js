import { publishFirst } from "./isolated-site.js";
import test from "node:test";
import assert from "node:assert/strict";
import { isolatedSite } from "./isolated-site.js";
import { monthVersion } from "../src/repositories/year-data.js";
import { directory } from "../src/repositories/work-events.js";
import { matrix, suggestions } from "../../frontend/src/work-events.ts";
import { defaults } from "../src/services/catalog.js";

const endpoint = "/work-events";
test("identity never merges on name or reused number alone", () => {
  const { people, keys } = directory(
    [
      [2024, 1, "A"],
      [2025, 1, " a "],
      [2026, 2, "A"],
      [2026, 1, "B"],
    ].map(([year, employee_id, name]) => ({ year, employee_id, name })),
  );
  assert.equal(people.size, 3);
  assert.equal(keys.get("2024:1"), keys.get("2025:1"));
  assert.ok([...people.values()].every((p) => p.conflict));
});

test("historical activities, dates, grouping, split, edits, undo and access", async (t) => {
  const { client } = await isolatedSite(t),
    api = await client("admin"),
    employee = await client("employee");
  let data = await api(endpoint);
  const [a, b] = data.people.map((p) => p.key);
  const draft = {
    action: "add",
    ids: [],
    name: "Test",
    code: "CT",
    abroad: true,
    start: "2023-12-30",
    end: "2024-01-02",
    members: [{ person: a }, { person: b, start: "2024-01-01" }],
  };
  const send = async (body, status = 200) => {
    await api(endpoint, { revision: data.revision, ...body }, status);
    data = await api(endpoint);
  };
  await employee(endpoint, draft, 403);
  await send({ ...draft, end: "2023-02-29" }, 400);
  await send({ ...draft, members: [{ person: a }, { person: a }] }, 400);
  const old = data.revision;
  await send(draft);
  await send({ ...draft, revision: old }, 409);
  await send(draft, 400);
  assert.equal((await employee(endpoint)).events.length, 1);
  const filter = { from: 2023, to: 2024, scope: "true", person: "", code: "CT", title: "" };
  const result = matrix(data, filter);
  assert.equal(result.rows[0].ctDays, 4);
  assert.equal(result.rows[0].ct, 1);
  assert.equal(result.rows[0].dt, 0);
  assert.deepEqual(result.rows[0].years, [1, 0]);
  assert.deepEqual(result.rows[1].years, [0, 1]);
  assert.equal(matrix(data, { ...filter, from: 2024, person: a }).rows[0].ctDays, 2);
  assert.equal(matrix(data, { ...filter, from: 2024, person: a }).rows[0].nn, 0);
  assert.equal(matrix(data, { ...filter, scope: "false" }).events.length, 0);
  const ids = () => data.events.map((e) => e.id);
  await send({ action: "split", ids: ids(), parts: [1] });
  assert.equal(ids().length, 2);
  await send({ action: "merge", ids: ids(), name: "Combined" });
  assert.equal(data.events[0].members.length, 2);
  await send({ ...draft, action: "edit", ids: ids(), name: "New", code: "DT", abroad: false });
  assert.equal(data.events[0].code, "DT");
  const edited = matrix(data, { ...filter, code: "DT", scope: "false" });
  assert.equal(edited.rows[0].dt, 1);
  assert.equal(edited.rows[0].ct, 0);
  await send({ action: "delete", ids: ids() });
  assert.equal(data.events.length, 0);
  await send({ action: "undo" });
  assert.equal(data.events[0].name, "New");
  await send({ action: "undo" });
  assert.equal(data.events[0].name, "Combined");
  await send({ action: "split", ids: ids(), date: "2024-01-01" });
  assert.equal(data.events.length, 2);
  assert.equal(data.events[0].members[0].end, "2023-12-31");
});

test("scope survives import, publish, recall, undo; confirmed links follow live cells", async (t) => {
  const { db, client } = await isolatedSite(t),
    api = await client("admin");
  const month = "2027-03",
    day = month + "-01",
    next = month + "-02",
    path = "/operations/" + month;
  const schedule = Object.fromEntries(
    Array.from({ length: 31 }, (_, i) => [
      month + "-" + String(i + 1).padStart(2, "0"),
      { 1: "1", 2: "2", 3: "3", 4: "OFF", 5: "OFF", 6: "OFF", 7: "OFF" },
    ]),
  );
  schedule[day][7] = "DT";
  const { insert, digest } = await monthVersion(db, month, schedule, "test");
  await db.batch([
    insert,
    db
      .prepare(
        "INSERT INTO operation_months(month,proposal,proposal_baseline,applied_generation) SELECT month,id,id,0 FROM month_versions WHERE digest=?",
      )
      .bind(digest),
  ]);
  const rules = { ...defaults, leaders: 0, headcount: 1, overlap: "warn" };
  await api(
    "/operations/policy",
    { revision: 0, proposed: rules, official: rules },
    200,
    "PUT",
  );
  let channel = "/proposed",
    board = await api(path + channel);
  async function edit(body) {
    await api(path + channel + "/edit", { revision: board.revision, accept: true, ...body });
    board = await api(path + channel);
  }
  const cell = (id, d = day) => ({ day: d, employee_id: id, code: "CT", note: "Test", abroad: true });
  await edit({
    cells: [cell(4), cell(4, next), cell(5), cell(5, next), { ...cell(6), note: "Test abroad" }],
  });
  assert.equal(board.abroad[day + ":4"], true);
  await api(path + "/import", { month, revision: board.revision, schedule: board.schedule, accept: true });
  board = await api(path + channel);
  assert.equal(board.abroad[day + ":4"], true);
  assert.equal((await api(endpoint)).events.length, 0);
  await api(path + "/publish", { revision: await publishFirst(api, path, board.revision), accept: true });
  channel = "/official";
  board = await api(path + channel);
  let data = await api(endpoint);
  assert.equal(data.events.length, 3);
  assert.equal(data.events.find((e) => e.code === "DT").abroad, null);
  assert.equal(data.events.find((e) => e.name === "Test").members.length, 2);
  assert.ok(suggestions(data.events).length);
  const ids = data.events.filter((e) => e.abroad).map((e) => e.id);
  await api(endpoint, { action: "merge", ids, revision: data.revision, name: "Joined" });
  data = await api(endpoint);
  const joined = data.events.find((e) => e.name === "Joined");
  assert.equal(joined.members.length, 3);
  await api(endpoint, { action: "delete", ids: [joined.id], revision: data.revision }, 400);
  await edit({ cells: [{ ...cell(6), abroad: false }] });
  assert.equal(board.abroad[day + ":6"], false);
  assert.equal((await api(endpoint)).events.find((e) => e.name === "Joined").members.length, 2);
  await edit({ undo: board.history[0].id });
  assert.equal(board.abroad[day + ":6"], true);
  assert.equal((await api(endpoint)).events.find((e) => e.name === "Joined").members.length, 3);
  await api(path + "/recall", { revision: board.revision, keep: true });
  assert.equal((await api(endpoint)).events.length, 0);
  board = await api(path + "/proposed");
  assert.equal(board.abroad[day + ":6"], true);
  await api(path + "/publish", { revision: board.revision, accept: true });
  assert.equal((await api(endpoint)).events.find((e) => e.name === "Joined").members.length, 3);
});
