import test from "node:test";
import assert from "node:assert/strict";
import { isolatedSite } from "./isolated-site.js";
import { monthVersion } from "../src/repositories/year-data.js";
import { defaults } from "../src/services/catalog.js";
import { createRequire } from "node:module";
import { writeSchedule, readSchedule, writeReport } from "../../frontend/src/excel.ts";
import { reviewUi } from "../../frontend/tests/planning.mjs";

test("XLSX → preview → scoped exception → publication and recheck after edits", async (t) => {
  const { db, client, origin, tokens } = await isolatedSite(t);
  const api = await client("admin"),
    employee = await client("employee");
  const month = "2027-03",
    path = "/operations/" + month,
    first = month + "-01";
  const schedule = Object.fromEntries(
    Array.from({ length: 31 }, (_, i) => [
      month + "-" + String(i + 1).padStart(2, "0"),
      { 1: "1", 2: "2", 3: "3", 4: "OFF" },
    ]),
  );
  const { insert, digest } = await monthVersion(db, month, schedule, "test");
  await db.batch([
    insert,
    db
      .prepare(
        `INSERT INTO operation_months(month,proposal,proposal_baseline,applied_generation)
    SELECT month,id,id,0 FROM month_versions WHERE digest=?`,
      )
      .bind(digest),
  ]);
  // With default overlap="block" and adjacent months unpublished, importing an unchanged Excel schedule must NOT emit fake block overlap errors on day 1 or next month day 1.
  const initial = await api(path + "/proposed");
  const cleanPreview = await api(path + "/import", {
    month,
    revision: initial.revision,
    schedule,
    preview: true,
  });
  assert.deepEqual(
    cleanPreview.checks.issues.filter((i) => i.level === "block" && i.rule === "overlap"),
    [],
  );
  assert.ok(
    cleanPreview.checks.issues.some((i) => i.rule === "overlap" && i.shift === 0 && i.level === "warn"),
  );
  const rules = { ...defaults, leaders: 0, headcount: 1, overlap: "warn" };
  await api(
    "/operations/policy",
    { revision: 0, proposed: rules, official: rules, confirm_swaps: false },
    200,
    "PUT",
  );
  const board = await api(path + "/proposed");
  const file = async (b) => new File([await writeSchedule(b)], "roster.xlsx");
  const read = (f) => readSchedule(f, month, board.schedule);
  const original = await file(board);
  assert.deepEqual(await read(original), schedule);
  await assert.rejects(readSchedule(original, "2027-04", schedule));
  await assert.rejects(read(new File(["bad"], "test.xlsx")));
  const bad = structuredClone(board);
  bad.employees[1].id = bad.employees[0].id;
  await assert.rejects(read(await file(bad)), /ID/);
  const changed = structuredClone(board);
  changed.schedule[first][1] = "OFF";
  const source = await file(changed);
  const imported = await read(source);
  const body = { month, revision: board.revision, schedule: imported, preview: true };
  await employee(path + "/import", body, 403);
  await api(path + "/import", { ...body, schedule: {} }, 400);
  await api(
    path + "/import",
    { ...body, schedule: { ...imported, [first]: { ...imported[first], 1: "=1" } } },
    400,
  );
  const preview = await api(path + "/import", body);
  assert.equal(preview.changes.length, 1);
  const keys = preview.checks.issues.filter((i) => i.level === "block").map((i) => i.key);
  assert.equal(keys.length, 1);
  assert.deepEqual((await api(path + "/proposed")).schedule, schedule);
  const commit = { ...body, preview: false, accept: true };
  await api(path + "/import", commit, 400);
  await api(path + "/import", { ...commit, exceptions: keys }, 400);
  const approved = {
    ...commit,
    exceptions: keys,
    reason: "Test approval",
    original: { name: "test.xlsx", data: Buffer.from(await source.arrayBuffer()).toString("base64") },
  };
  await api(path + "/import", approved);
  await api(path + "/import", approved, 409);
  const pending = await api(path + "/proposed");
  assert.deepEqual(pending.schedule, imported);
  const download = await fetch(origin + "/api" + path + "/files/" + pending.history[0].id, {
    headers: { Cookie: "CF_Authorization=" + tokens.admin },
  });
  assert.equal(download.status, 200);
  assert.deepEqual(Buffer.from(await download.arrayBuffer()), Buffer.from(await source.arrayBuffer()));
  await employee(path + "/files/" + pending.history[0].id, undefined, 403, "GET");
  assert.equal(pending.history[0].exceptions[0].reason, approved.reason);
  const publish = { revision: pending.revision, preview: true };
  const checks = await api(path + "/publish", publish);
  assert.ok(checks.issues.some((i) => i.approved));
  await api(path + "/publish", { ...publish, preview: false, accept: true });
  const live = await api(path + "/official");
  assert.deepEqual(live.schedule, imported);
  assert.ok(live.checks.issues.some((i) => i.approved));
  assert.ok(!(await employee(path + "/official")).history[0].exceptions);
  await api(path + "/import", { ...body, revision: live.revision }, 409);
  const edit = {
    revision: live.revision,
    cells: [{ day: first, employee_id: 2, code: "OFF" }],
    accept: true,
  };
  const next = await api(path + "/official/edit", { ...edit, preview: true });
  assert.ok(next.checks.issues.some((i) => i.level === "block" && !i.approved));
  await api(path + "/official/edit", { ...edit, exceptions: keys, reason: "Test" }, 400);
  assert.deepEqual((await api(path + "/official")).schedule, imported);
  const needed = next.checks.issues.filter((i) => i.level === "block" && !i.approved).map((i) => i.key);
  await api(path + "/official/edit", { ...edit, exceptions: needed, reason: "Second decision" });
  const updated = await api(path + "/official");
  assert.equal(updated.schedule[first][2], "OFF");
  assert.equal(updated.history[0].exceptions.length, 2);
  const undo = { revision: updated.revision, undo: updated.history[0].id, accept: true };
  await api(path + "/official/edit", undo);
  const undone = await api(path + "/official");
  assert.deepEqual(undone.schedule, imported);
  const swap = {
    revision: undone.revision,
    accept: true,
    pairs: [
      [
        { day: first, employee_id: 2 },
        { day: first, employee_id: 4 },
      ],
    ],
  };
  await api(path + "/official/edit", swap);
  assert.equal((await api(path + "/official")).schedule[first][4], "2");
  // Temporarily fix day 1 headcount, then undo: prior approved exception from history[1] must survive without re-entering reason.
  const fix = {
    revision: (await api(path + "/official")).revision,
    accept: true,
    cells: [{ day: first, employee_id: 1, code: "1" }],
  };
  await api(path + "/official/edit", fix);
  const fixed = await api(path + "/official");
  assert.ok(!fixed.checks.issues.some((i) => i.level === "block"));
  await api(path + "/official/edit", {
    revision: fixed.revision,
    undo: fixed.history[0].id,
    accept: true,
  });
  const afterUndo = await api(path + "/official");
  assert.equal(afterUndo.schedule[first][1], "OFF");
  assert.ok(afterUndo.checks.issues.some((i) => i.approved));
  // Recall back to proposed preserves approved exceptions on the restored schedule.
  await api(path + "/recall", { revision: afterUndo.revision, keep: true });
  const recalled = await api(path + "/proposed");
  assert.ok(recalled.checks.issues.some((i) => i.approved));
});

const { Workbook } = createRequire(new URL("../../frontend/package.json", import.meta.url))("exceljs");
test("Workbook rejects formula cells, wrong dates and missing IDs; accepts Excel double shifts", async () => {
  const month = "2028-02";
  const book = new Workbook(),
    sheet = book.addWorksheet(month);
  const row = sheet.addRow(["ID", "Name", 1, 2]);
  const person = sheet.addRow([1, "Test", 1.3, "ĐT"]);
  const reference = { "2028-02-01": { 1: "OFF" }, "2028-02-02": { 1: "OFF" } };
  const read = async () =>
    readSchedule(new File([await book.xlsx.writeBuffer()], "test.xlsx"), month, reference);
  const ok = await read();
  assert.equal(ok["2028-02-01"][1], "1,3");
  assert.equal(ok["2028-02-02"][1], "DT");
  person.getCell(3).value = { richText: [{ text: "1," }, { text: " 3" }] };
  assert.equal((await read())["2028-02-01"][1], "1,3");
  person.getCell(3).value = { formula: "1+1", result: 2 };
  await assert.rejects(read(), /công thức/);
  person.getCell(3).value = 1;
  row.getCell(4).value = 1;
  await assert.rejects(read(), /Ngày/);
  row.getCell(4).value = 2;
  person.getCell(1).value = null;
  await assert.rejects(read(), /Thiếu dòng/);
});
test("Reports export three V9 sheets with literal names, notes and filtered totals", async () => {
  const report = {
    year: 2027,
    period: "2027",
    annual: [],
    metrics: { total: "Tổng" },
    summary: [{ name: "=1", total: 2 }],
    totals: { total: 2 },
    details: [{ name: "Test", code: "DT", start: "2027-01-01", end: "2027-01-02", days: 2, note: "=1+1" }],
  };
  const book = new Workbook();
  await book.xlsx.load(await writeReport(report));
  assert.deepEqual(
    book.worksheets.map((s) => s.name),
    ["Tổng hợp công", "Tổng hợp CT ĐT", "Chi tiết"],
  );
  assert.equal(book.worksheets[1].getCell("B4").value, 2);
  assert.equal(book.worksheets[1].getCell("A3").value, "=1");
  assert.equal(book.worksheets[1].autoFilter, "A2:B3");
  assert.equal(book.worksheets[2].getCell("C3").numFmt, "yyyy-mm-dd");
  assert.equal(book.worksheets[2].getCell("F3").value, "=1+1");
});

test("ReviewDialog and HistoryDialog enforce admin exception approval and render audit details", reviewUi);
