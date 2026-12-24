import { publishFirst } from "./isolated-site.js";
import test from "node:test";
import { showOther } from "../src/repositories/other.js";
import assert from "node:assert/strict";
import { isolatedSite } from "./isolated-site.js";
import { monthVersion } from "../src/repositories/year-data.js";
import { defaults } from "../src/services/catalog.js";
import { createRequire } from "node:module";
import { writeSchedule, writeApprovalSchedule, readSchedule, writePersonnel } from "../../frontend/src/excel.ts";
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
    { revision: 0, proposed: rules, official: rules },
    200,
    "PUT",
  );
  const board = await api(path + "/proposed");
  const file = async (b) => new File([await writeSchedule(b)], "roster.xlsx");
  const read = (f) => readSchedule(f, month, board.schedule);
  const original = await file(board);
  const registration = await file({ ...board, kind:"registration",
    registrations:[{ day:first, employee_id:4, code:"BKD", note:"", updated_at:"", updated_by:"Test" }] });
  assert.equal((await read(registration))[first][4],"BKD");
  const regBook = new Workbook();
  await regBook.xlsx.load(await registration.arrayBuffer());
  const row = regBook.worksheets[0].getRows(1, regBook.worksheets[0].rowCount).find(r => r.getCell(3).value === "BKD");
  assert.equal(row.getCell(3).font.color.argb, "FFB45309");
  assert.equal(Boolean(row.getCell(3).font.bold), false);
  assert.equal(board.schedule[first][4],"OFF");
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
  const publish = { revision: await publishFirst(api, path, pending.revision), preview: true };
  const leadership = await api(path + "/proposed?view=first");
  assert.deepEqual(leadership.schedule, imported);
  assert.ok(leadership.checks.issues.some(i => i.approved));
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
    pairs: [
      [
        { day: month + "-10", employee_id: 2 },
        { day: month + "-10", employee_id: 4 },
      ],
    ],
  };
  // Pre-existing warnings (e.g. day 1 missing previous boundary) must NOT require re-accepting on an unrelated swap.
  const swapPreview = await api(path + "/official/edit", { ...swap, preview: true });
  assert.ok(swapPreview.checks.issues.some((i) => i.level === "warn" && i.existing));
  // Introducing a new overlap warning on day 10 still requires accept: true.
  await api(path + "/official/edit", swap, 400);
  await api(path + "/official/edit", { ...swap, accept: true });
  assert.equal((await api(path + "/official")).schedule[month + "-10"][4], "2");
  // Swap on day 15 between 2 and 3 (both working, no new warnings) succeeds WITHOUT accept: true even though day 1 warning still exists.
  const cleanSwap = {
    revision: (await api(path + "/official")).revision,
    pairs: [
      [
        { day: month + "-15", employee_id: 2 },
        { day: month + "-15", employee_id: 3 },
      ],
    ],
  };
  await api(path + "/official/edit", cleanSwap);
  assert.equal((await api(path + "/official")).schedule[month + "-15"][2], "3");
  // Swap on day 12 giving employee 3 (who worked "3" on day 11) shift "1" must trigger rest_3_1 block.
  const bad31 = {
    revision: (await api(path + "/official")).revision,
    pairs: [
      [
        { day: month + "-12", employee_id: 1 },
        { day: month + "-12", employee_id: 3 },
      ],
    ],
  };
  const bad31Preview = await api(path + "/official/edit", { ...bad31, preview: true });
  const issues31 = bad31Preview.checks.issues.filter((i) => i.rule === "rest_3_1");
  assert.deepEqual(
    issues31.map((i) => [i.day, i.shift, i.level]),
    [
      [month + "-12", 1, "block"],
      [month + "-13", 1, "block"],
    ],
  );
  const keys31 = issues31.map((i) => i.key);
  await api(path + "/official/edit", bad31, 400);
  await employee(path + "/official/edit", { ...bad31, exceptions: keys31, reason: "Thử" }, 403);
  await api(path + "/official/edit", { ...bad31, exceptions: keys31, reason: "Đổi ca đột xuất" });
  const after31 = await api(path + "/official");
  assert.equal(after31.schedule[month + "-12"][3], "1");
  await api(path + "/official/edit", { revision: after31.revision, undo: after31.history[0].id });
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
test("Approval schedule export formats sign-off form, hides BKD/OFF, and preserves official palette", async () => {
  const buf = await writeApprovalSchedule({
    month: "2027-01",
    today: "2026-12-22",
    kind: "official",
    status: "published",
    version_id: 1,
    days: [
      { date: "2027-01-01", day: 1, weekday: 4, holiday: "Tết Dương lịch" },
      { date: "2027-01-02", day: 2, weekday: 5, holiday: null },
      { date: "2027-01-04", day: 4, weekday: 0, holiday: null },
      { date: "2027-01-05", day: 5, weekday: 1, holiday: null },
    ],
    employees: [
      { id: 1, name: "Nguyễn Văn A", role: "SHIFT", leader: true },
      { id: 2, name: "Trần Văn B", role: "OTHER", leader: false },
    ],
    schedule: {
      "2027-01-01": { 1: "1", 2: "OFF" },
      "2027-01-02": { 1: "BKD", 2: "LD" },
      "2027-01-04": { 1: "DT", 2: "T" },
      "2027-01-05": { 1: "T", 2: "OFF" },
    },
    statistics: [],
    registrations: [],
  });
  const book = new Workbook();
  await book.xlsx.load(buf);
  const sheet = book.getWorksheet("2027-01");
  assert.ok(sheet);
  assert.equal(sheet.getCell("A5").value, "LỊCH ĐI CA THÁNG 01 NĂM 2027");
  assert.equal(sheet.getCell("C6").fill.fgColor.argb, "FFB42318");
  assert.equal(sheet.getCell("D6").fill.fgColor.argb, "FF2464B5");
  assert.equal(sheet.getCell("E6").fill.fgColor.argb, "FF0B4EA2");
  assert.equal(sheet.getCell("C8").value, 1);
  assert.equal(sheet.getCell("C8").fill.fgColor.argb, "FFFDEBEC");
  assert.equal(sheet.getCell("D8").value, null);
  assert.equal(sheet.getCell("D8").fill.fgColor.argb, "FFE9F3FB");
  assert.equal(sheet.getCell("E8").value, "ĐT");
  assert.equal(sheet.getCell("E8").font.color.argb, "FF6D28D9");
  assert.equal(sheet.getCell("C9").value, null);
  assert.equal(sheet.getCell("D9").value, "LĐ");
  assert.equal(sheet.getCell("E9").value, "T");
  assert.equal(sheet.getCell("E9").font.color.argb, "FF203E53");
  assert.deepEqual(sheet.getCell("F8").font, sheet.getCell("E9").font);
  assert.equal(sheet.getCell("F8").fill.fgColor.argb, "FFEEE4FF");
  assert.equal(Boolean(sheet.getCell("F8").font.bold), false);
  assert.equal(sheet.getCell("B11").value, "./.");
  assert.equal(sheet.getCell("B11").font.color.argb, "FFFFFFFF");
  assert.equal(sheet.getCell("B12").value, "Nơi nhận:");
  assert.equal(sheet.getCell("B12").font.color.argb, "FFFFFFFF");
  assert.equal(sheet.getCell("B13").value, "Ghi chú");
  assert.equal(sheet.getCell("B13").font.color.argb, "FF000000");
  const texts = [];
  sheet.eachRow((r) => r.eachCell((c) => texts.push(String(c.value ?? ""))));
  assert.ok(texts.includes("Lãnh đạo phòng"));
  assert.ok(texts.includes("Phạm Minh Đức"));
  assert.ok(!texts.some((t) => t.includes("Các ĐĐV")));
});

test("Personnel export writes selected columns and literal cell values", async () => {
  const buf = await writePersonnel(
    "Danh sách nhân sự · Tháng 03/2027 · 2 người",
    ["ID", "Họ và tên", "Email"],
    [
      [1, "Nguyễn Văn A", "a@example.com"],
      [2, "=1+1", ""],
    ],
  );
  const book = new Workbook();
  await book.xlsx.load(buf);
  const sheet = book.getWorksheet("Nhân sự");
  assert.ok(sheet);
  assert.equal(sheet.getCell("A1").value, "Danh sách nhân sự · Tháng 03/2027 · 2 người");
  assert.deepEqual(
    [sheet.getCell("A2").value, sheet.getCell("B2").value, sheet.getCell("C2").value],
    ["ID", "Họ và tên", "Email"],
  );
  assert.equal(sheet.getCell("B4").value, "=1+1");
  assert.equal(sheet.autoFilter, "A2:C4");
});

test("ReviewDialog and HistoryDialog enforce admin exception approval and render audit details", reviewUi);

test("OTHER defaults to T except holidays and weekends, explicit entries win", () => {
  const view = {
    employees: [],
    schedule: {
      "2027-03-01": {},
      "2027-03-02": {},
      "2027-03-06": {},
      "2027-03-07": {},
    },
  };
  showOther(view, [{ employee_id: 7, is_other: 1 }], '{"2027-03-07:7":{"code":"P"}}', {
    "2027-03-02": "Test",
  });
  assert.deepEqual(
    Object.values(view.schedule).map((d) => d[7]),
    ["T", "OFF", "OFF", "P"],
  );
});

test("OTHER never replaces active staff or exposes inactive profiles", () => {
  const view = { employees: [{ id: 1, role: "SHIFT" }], schedule: { "2027-03-01": { 1: "2" } } };
  showOther(
    view,
    [
      { employee_id: 1, is_other: 1 },
      { employee_id: 2, is_other: 0 },
      { employee_id: 3, is_other: 1 },
    ],
    JSON.stringify({ "2027-03-01:3": { code: "DT" } }),
  );
  assert.deepEqual(view.schedule["2027-03-01"], { 1: "2", 3: "DT" });
  assert.deepEqual(
    view.employees.map((p) => p.role),
    ["SHIFT", "OTHER"],
  );
});

test("OTHER calendar survives Excel, publication and edits outside shift versions", async (t) => {
  const { db, client } = await isolatedSite(t);
  const api = await client("admin");
  const month = "2027-03",
    day = month + "-01",
    path = "/operations/" + month;
  const personnel = "/years/2027/personnel";
  const person = {
    employee_id: 88,
    name: "Test",
    job_title: "",
    email: "",
    role: "OTHER",
    effective_from: day,
    notify_all_swaps: false,
    leader: false,
    can_night: false,
    can_morning: false,
    can_afternoon: false,
    admin_support: false,
    admin_holiday_support: false,
  };
  const base = Object.fromEntries(
    Array.from({ length: 31 }, (_, i) => [
      month + "-" + String(i + 1).padStart(2, "0"),
      { 1: "1", 2: "2", 3: "3", 4: "OFF" },
    ]),
  );
  const { insert, digest } = await monthVersion(db, month, base, "test");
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
  const original = await api(path + "/proposed");
  await api(personnel, person, 201);
  const role = async (m) => (await api(personnel + "?month=" + m)).people.find((p) => p.id === 88).role;
  assert.equal(await role("2027-02"), "INACTIVE");
  assert.equal(await role(month), "OTHER");
  const board = await api(path + "/proposed");
  assert.equal(board.employees.at(-1).role, "OTHER");
  assert.deepEqual(board.checks, original.checks);
  assert.deepEqual(
    board.statistics.filter((p) => p.employee_id !== 88),
    original.statistics,
  );
  assert.equal(board.statistics.at(-1).basic_work, 23);
  assert.equal(board.schedule[day][88], "T");
  assert.equal(board.schedule["2027-03-06"][88], "OFF");
  const revision = board.revision;
  const cell = { day, employee_id: 88, code: "1" };
  await api(path + "/proposed/edit", { revision, cells: [{ ...cell, code: "4" }], preview: true }, 400);
  await api(path + "/proposed/edit", { revision, cells: [{ ...cell, code: "1,3" }], preview: true }, 400);
  await api(
    path + "/proposed/edit",
    {
      revision,
      pairs: [[{ day, employee_id: 1 }, { day, employee_id: 3 }, "1,3"]],
      preview: true,
    },
    400,
  );
  for (const code of ["1", "2", "3"]) {
    const preview = await api(path + "/proposed/edit", {
      revision,
      cells: [{ ...cell, code }],
      preview: true,
    });
    assert.equal(preview.changes[0].code, code);
    assert.deepEqual(preview.checks, {
      ...original.checks,
      issues: original.checks.issues.map((i) => ({ ...i, existing: true })),
    });
  }
  await api(
    path + "/proposed/edit",
    { revision, pairs: [[cell, { day, employee_id: 1 }]], preview: true },
    403,
  );
  await api(
    path + "/proposed/edit",
    {
      revision,
      pairs: [
        [
          { day: "2027-03-06", employee_id: 88 },
          { day, employee_id: 1 },
        ],
      ],
      preview: true,
    },
    403,
  );
  board.schedule[day][88] = "CT";
  board.schedule["2027-03-08"][88] = "LD";
  board.schedule["2027-03-02"][88] = "P";
  board.schedule["2027-03-03"][88] = "OFF";
  board.schedule["2027-03-02"][4] = "P";
  const xlsx = new File([await writeSchedule(board)], "test.xlsx");
  const book = new Workbook();
  await book.xlsx.load(await xlsx.arrayBuffer());
  const sheet = book.getWorksheet(month);
  assert.equal(sheet.getCell("A7").value, 88);
  assert.equal(sheet.getCell("J7").value, "LĐ");
  assert.equal(sheet.getCell("C7").fill.fgColor.argb, "FFFFFFFF");
  assert.match(sheet.getCell("C10").formula, /C[$]3:C[$]6/);
  const schedule = await readSchedule(xlsx, month, board.schedule);
  assert.deepEqual(schedule, board.schedule);
  // Simulate editing the actual workbook, including a decimal-comma double.
  for (const [i, value] of [1, 2, 3, 1.3].entries()) sheet.getCell(7, 6 + i).value = value;
  sheet.getCell("J7").value = " ld ";
  const editedFile = new File([await book.xlsx.writeBuffer()], "edited.xlsx");
  const edited = await readSchedule(editedFile, month, board.schedule);
  assert.equal(edited["2027-03-07"][88], "1,3");
  assert.equal(edited["2027-03-08"][88], "LD");
  await api(path + "/import", { revision, month, schedule: edited, preview: true }, 400);
  edited["2027-03-07"][88] = "3";
  const payload = { revision, month, schedule: edited, accept: true };
  assert.deepEqual((await api(path + "/import", { ...payload, preview: true })).checks, original.checks);
  await api(path + "/import", payload);
  const proposal = await api(path + "/proposed");
  await api(path + "/publish", { revision: await publishFirst(api, path, proposal.revision), accept: true });
  const live = await api(path + "/official");
  assert.equal(live.schedule[day][88], "CT");
  assert.equal(live.schedule["2027-03-02"][88], "P");
  assert.equal(live.schedule["2027-03-03"][88], "OFF");
  assert.equal(live.statistics.at(-1).basic_work, 24);
  assert.deepEqual(
    ["1", "2", "3"].map((k) => live.statistics.at(-1).counts[k]),
    [1, 1, 2],
  );
  assert.deepEqual(live.schedule, edited);
  assert.deepEqual(live.checks, original.checks);
  const exported = new File([await writeSchedule(live)], "official.xlsx");
  assert.deepEqual(await readSchedule(exported, month, live.schedule), edited);
  assert.equal(live.statistics.at(-1).counts.P, 1);
  assert.equal(live.statistics.at(-1).counts.LD, 1);
  for (const view of ["first","second","final"])
    assert.equal((await api(path + "/proposed?view=" + view)).schedule["2027-03-08"][88], "LD");
  assert.equal(live.statistics.find((p) => p.employee_id === 4).basic_work, 1);
  await api(path + "/official/edit", {
    revision: live.revision,
    accept: true,
    cells: [{ ...cell, code: "DT", note: "Test", abroad: true }],
  });
  const saved = await api(path + "/official");
  assert.equal(saved.schedule[day][88], "DT");
  assert.equal(saved.notes[day + ":88"], "Test");
  assert.equal(saved.abroad[day + ":88"], true);
  assert.ok((await api("/work-events")).events.some((e) => e.name === "Test" && e.abroad));
  assert.deepEqual(saved.checks, original.checks);
  const row = await db
    .prepare("SELECT schedule_json FROM month_versions WHERE id=?")
    .bind(saved.version_id)
    .first();
  base["2027-03-02"][4] = "P";
  assert.deepEqual(JSON.parse(row.schedule_json), base);
  await api(path + "/official/edit", {
    revision: saved.revision,
    accept: true,
    cells: [{ ...cell, code: "P" }],
  });
  const leave = await api(path + "/official");
  assert.equal(leave.statistics.at(-1).basic_work, 24);
  assert.equal(leave.statistics.at(-1).counts.P, 2);
  await api(path + "/official/edit", { revision: leave.revision, accept: true, undo: leave.history[0].id });
  const roster = await api(personnel + "?month=" + month);
  const { employee_id, name, job_title, email, notify_all_swaps, ...permissions } = person;
  const profile_revision = roster.people.find((p) => p.id === employee_id).profile_revision;
  await api(
    personnel + "/88",
    {
      generation: roster.generation,
      profile: { name, job_title, email, notify_all_swaps, profile_revision },
      staffing: { ...permissions, role: "INACTIVE", effective_from: "2027-04-01" },
    },
    200,
    "PATCH",
  );
  assert.equal(await role("2027-04"), "INACTIVE");
  assert.equal(await role(month), "OTHER");
  assert.equal((await api(path + "/official")).schedule[day][88], "DT");
});
