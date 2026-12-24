import { planningRoute } from "../src/routes/planning.js";
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { localD1 } from "./local-d1.js";
import { importV8 } from "../tools/import-v8.js";
import { makeDraftContext } from "../src/services/years.js";
import { readYearContext } from "../src/repositories/context.js";
import { catalogRoute } from "../src/routes/catalog.js";

const year = 2096;
const day = "2096-02-29";

function snapshot(t) {
  const source = new DatabaseSync(":memory:");
  t.after(() => source.close());
  source.exec(readFileSync("tests/v8-schema.sql", "utf8"));
  source.exec(`
    ALTER TABLE registrations ADD COLUMN note TEXT NOT NULL DEFAULT '';
    ALTER TABLE registrations ADD COLUMN updated_at TEXT NOT NULL DEFAULT '';
    INSERT INTO web_meta VALUES ('schema_version','7'), ('gmail','{}');
    INSERT INTO registrations VALUES ('2096-02','2096-02-29',1,'CT','test','Training','2096-01-01');
  `);
  const ctx = makeDraftContext(year);
  ctx.employees[1] = "Test A";
  ctx.employees[2] = "Test B";
  for (const d of ctx.days) {
    ctx.staff[d] = { 1: { role: "SHIFT" }, 2: { role: "ADMIN" } };
    ctx.demands[d] = Object.fromEntries(
      [1, 2, 3].map((i) => [
        i,
        { min_staff: 1, exact_staff: null, min_leaders: 0 },
      ]),
    );
  }
  source
    .prepare("INSERT INTO years(year,context_json,generation) VALUES (?,?,4)")
    .run(year, JSON.stringify(ctx));
  source.exec(`
    INSERT INTO employee_profiles(year,employee_id,name) VALUES (2096,1,'Test C'),(2096,2,'Test B');
    INSERT INTO year_revisions VALUES (1,2096,NULL,'annual','A','2096-01-01','test');
    UPDATE years SET current_revision_id=1;
    INSERT INTO operation_events(month,channel,epoch,action,actor,stamp,changes,file_data)
      VALUES ('2096-02','official',1,'test','test','2096-02-01','[]',X'0001FF');
    INSERT INTO mail_outbox(event_id,recipients,remaining,names,status)
      VALUES(1,'[]','[]','{}','sent');
  `);
  let id = 0;
  for (const m of Object.keys(ctx.months)) {
    const schedule = Object.fromEntries(
      ctx.days
        .filter((d) => d.startsWith(m))
        .map((d) => [d, { 1: d === day ? "1" : "OFF", 2: "T" }]),
    );
    source
      .prepare("INSERT INTO month_versions VALUES (?,?,?,?,?,?)")
      .run(++id, m, "test", JSON.stringify(schedule), day, "test");
    source.prepare("INSERT INTO revision_months VALUES (1,?,?)").run(m, id);
    if (m === "2096-02") {
      schedule[day][1] = "2";
      source
        .prepare("INSERT INTO month_versions VALUES (99,?,?,?,?,?)")
        .run(m, "published", JSON.stringify(schedule), day, "test");
      source.exec(
        "INSERT INTO month_states(month,published_id) VALUES ('2096-02',99)",
      );
      source.exec(`INSERT INTO operation_months(month,current,official_changes_json)
        VALUES('2096-02',99,'{"2096-02-29":{"1":"CT"},"2096-02-28":{"1":"1,3"}}')`);
    }
  }
  return { source, ctx };
}

test("V8 to local D1 preserves daily data, history and version pointers", async (t) => {
  const db = await localD1(t);
  const { source, ctx } = snapshot(t);
  source.exec("UPDATE years SET current_revision_id=999");
  await assert.rejects(importV8(source, db), /Invalid year revision/);
  source.exec("UPDATE years SET current_revision_id=1");
  const counts = await importV8(source, db);
  assert.equal(counts.year_context_days, 366);
  assert.equal(counts.month_versions, 13);
  assert.equal(counts.web_meta, 0);
  assert.equal(counts.mail_outbox, 1);
  assert.deepEqual((await readYearContext(db, year)).context, ctx);
  assert.equal(
    await db
      .prepare("SELECT hex(file_data) FROM operation_events")
      .first("hex(file_data)"),
    "0001FF",
  );
  assert.equal(
    await db.prepare("SELECT note FROM registrations").first("note"),
    "Training",
  );
  assert.equal(
    await db.prepare("SELECT COUNT(*) AS n FROM users").first("n"),
    0,
  );
  await assert.rejects(
    importV8(source, db),
    /stale_personnel_edit|CHECK constraint/,
  );
  assert.equal((await readYearContext(db, year)).generation, 4);
  await exerciseRoutes(db);
});
async function exerciseRoutes(db) {
  const admin = { id: 1, username: "test", role: "admin", employee_id: null };
  const employee = {
    id: 2,
    username: "test2",
    role: "employee",
    employee_id: 1,
  };
  const viewer = {
    id: 3,
    username: "test3",
    role: "viewer",
    employee_id: null,
  };
  for (const u of [admin, employee, viewer]) {
    await db
      .prepare(
        "INSERT INTO users(id,username,name,role,employee_id,access_email) VALUES(?,?,?,?,?,?)",
      )
      .bind(
        u.id,
        u.username,
        "Test",
        u.role,
        u.employee_id,
        u.username + "@example.invalid",
      )
      .run();
  }
  async function route(
    path,
    method = "GET",
    body,
    user = admin,
    expected = 200,
  ) {
    const req = new Request("https://example.invalid/api" + path, {
      method,
      body: JSON.stringify(body),
    });
    const r = await catalogRoute(
      req,
      db,
      user.username + "@example.invalid",
      method === "GET" ? null : user,
      (value, status = 200) => Response.json(value, { status }),
    );
    const result = await r.json();
    assert.equal(r.status, expected, path + " " + (result.detail ?? ""));
    return result;
  }
  const base = "/years/2096";
  const summary = await route(base);
  assert.equal(summary.months.length, 12);
  assert.equal(summary.months[1].registration_count, 1);
  assert.equal(summary.months[1].current, 99);
  assert.equal(
    (await route(base + "/statistics?view=year"))[0].shift_ot_minutes,
    45,
  );
  assert.equal((await route(base + "/statistics"))[0].shift_ot_minutes, 30);
  // Overtime statistics follows Lịch thực tế (including operational 1,3 and T for SHIFT).
  assert.equal((await route(base + "/overtime-statistics"))[0].shift_ot_minutes, 75);
  const savedOfficialChanges = await db
    .prepare("SELECT official_changes_json FROM operation_months WHERE month='2096-02'")
    .first("official_changes_json");
  await db
    .prepare("UPDATE operation_months SET official_changes_json=? WHERE month='2096-02'")
    .bind(JSON.stringify({ "2096-02-27": { 1: "1,3" }, "2096-02-28": { 1: "T" } }))
    .run();
  const liveOt = await route(base + "/overtime-statistics");
  assert.equal(liveOt[0].shift_ot_minutes, 105);
  assert.equal(liveOt[0].monthly_shift_ot["2096-02"], 105);
  await db
    .prepare("UPDATE operation_months SET official_changes_json=? WHERE month='2096-02'")
    .bind(savedOfficialChanges)
    .run();
  const marchSchedule = JSON.parse(
    await db
      .prepare("SELECT schedule_json FROM month_versions WHERE month='2096-03' LIMIT 1")
      .first("schedule_json"),
  );
  marchSchedule["2096-03-10"][1] = "1";
  const patchedQuotas = Object.fromEntries(
    summary.months.map((m) => [m.month, { 1: 20, 2: 20 }]),
  );
  await db.batch([
    db.prepare("INSERT INTO year_revisions VALUES (2,2096,1,'year_balance','B','2096-01-02','test')"),
    db
      .prepare("INSERT INTO month_versions VALUES (100,'2096-03','cand',?,'2096-01-02','test')")
      .bind(JSON.stringify(marchSchedule)),
    db.prepare(
      "INSERT INTO revision_months SELECT 2,month,CASE WHEN month='2096-03' THEN 100 ELSE version_id END FROM revision_months WHERE revision_id=1",
    ),
    db
      .prepare(
        `INSERT INTO jobs(id,workflow,year,month,status,actor,created_at,finished_at,request_json,source_generation,result_id,applied,result_context_patch)
         VALUES (1,'year_balance',2096,NULL,'succeeded','test','2096-01-02','2096-01-02','{}',4,2,0,?),
                (2,'repair',2096,'2096-03','succeeded','test','2096-01-02','2096-01-02','{}',4,100,0,'{}')`,
      )
      .bind(JSON.stringify({ standard_work: patchedQuotas })),
  ]);
  await route(base + "/statistics?job_id=0", "GET", undefined, admin, 400);
  await route(base + "/statistics?job_id=2", "GET", undefined, admin, 404);
  const candidateStats = await route(base + "/statistics?job_id=1");
  assert.equal(candidateStats[0].shift_ot_minutes, 75);
  assert.equal(candidateStats[0].basic_work, 2);
  assert.equal(candidateStats[0].standard_work, 240);
  assert.equal((await route(base + "/statistics"))[0].shift_ot_minutes, 30);
  assert.equal(
    (await route("/operations/index", "GET", undefined, viewer)).latest,
    "2096-02",
  );
  const live = await route(
    "/operations/2096-02/official",
    "GET",
    undefined,
    viewer,
  );
  assert.equal(live.schedule[day][1], "CT");
  const final = await route("/operations/2096-02/proposed?view=final");
  assert.equal(final.version_id,live.version_id);
  assert.equal(final.schedule[day][1],live.before[day][1]);
  const readTime = user => planningRoute(new Request("https://example.invalid/api/attendance/2096-02"),{DB:db},{email:user.username+"@example.invalid"},null,(v,status=200)=>Response.json(v,{status}));
  assert.equal((await readTime(viewer)).status,403);
  const time=await (await readTime(admin)).json();
  assert.equal(time.people.find(p=>p.id===1).source.at(-1),"CT");
  assert.equal(live.notes[day + ":1"], "Training");
  assert.equal(live.employees[0].name, "Test C");
  assert.equal(live.statistics[0].basic_work, 3);
  assert.deepEqual(live.checks.counts["2096-02-28"], [1, 0, 1]);
  assert.equal(
    (await route("/operations/2096-02/proposed")).schedule[day][1],
    "1",
  );
  const windows = "/operations/windows",
    registration = "/months/2096-03/registrations";
  const selection = { months: ["2096-03"], opened: true, deadline: null };
  const request = {
    day: "2096-03-01",
    until: "2096-03-02",
    employee_id: 1,
    code: "DT",
    note: "Test",
    abroad: false,
    revision: 1,
  };
  const registrationView = "/operations/2096-03/proposed?view=registration";
  assert.equal((await route(registrationView, "GET", undefined, employee)).opened, true);
  await route(windows, "PUT", selection, employee, 403);
  await route(
    windows,
    "PUT",
    { ...selection, months: ["2096-01", "2096-02"] },
    admin,
    409,
  );
  assert.equal((await route("/operations/index")).months.length, 1);
  await route(registration, "POST", request, employee, 409);
  await route(windows, "PUT", selection);
  await route(
    windows,
    "PUT",
    {
      entries: [
        {
          month: "2096-04",
          opened: true,
          open_from: "2096-03-25",
          deadline: "2096-03-20",
        },
      ],
    },
    admin,
    400,
  );
  await route(windows, "PUT", {
    entries: [
      {
        month: "2096-04",
        opened: true,
        open_from: "2095-12-01",
        deadline: "2096-03-20",
      },
    ],
  });
  const aprilIdx = (await route("/operations/index")).months.find(
    (m) => m.month === "2096-04",
  );
  assert.equal(aprilIdx.open_from, "2095-12-01");
  assert.equal(aprilIdx.deadline, "2096-03-20");
  assert.equal(aprilIdx.opened, false);
  await route(windows, "PUT", {
    entries: [
      {
        month: "2096-04",
        opened: true,
        open_from: "2020-01-01",
        deadline: "2096-03-20",
      },
    ],
  });
  assert.equal(
    (await route("/operations/index")).months.find((m) => m.month === "2096-04")
      .opened,
    true,
  );
  await route(
    registration,
    "POST",
    { ...request, employee_id: 2 },
    employee,
    403,
  );
  await route(registration, "POST", { ...request, note: " " }, employee, 400);
  await route(registration, "POST", { ...request, code:"BKD", abroad:true }, employee, 400);
  await route(registration, "POST", request, employee);
  await route(registration, "POST", request, employee, 409);
  const march = await route("/operations/2096-03/proposed");
  assert.equal(march.registrations.length, 2);
  assert.ok(march.registrations.every(r=>r.abroad===0));
  assert.equal(march.revision, 2);
  assert.equal(march.schedule[request.day][1], "OFF");
  assert.equal((await route(base)).months[2].request_generation, 1);
  const tRequest = {...request,code:"T",revision:march.revision,note:"",abroad:null};
  await route(registration,"POST",{...tRequest,abroad:true},employee,400);
  await route(registration,"POST",{...tRequest,employee_id:2},employee,403);
  await route(registration,"POST",tRequest,employee);
  const tBoard = await route("/operations/2096-03/proposed");
  assert.equal(tBoard.registrations.length,2);
  assert.ok(tBoard.registrations.every(r=>r.code==="T" && r.abroad===null && r.note===""));
  assert.equal(tBoard.schedule[request.day][1],"OFF");
  await route(registration,"POST",{...tRequest,revision:tBoard.revision,code:"DELETE"},employee);
  assert.deepEqual((await route("/operations/2096-03/proposed")).registrations,[]);
  const lock = (visible) => route(windows, "PUT", {entries:[{month:"2096-03",visible,opened:false,open_from:null,deadline:null}]});
  await lock(false);
  await route(registrationView, "GET", undefined, employee, 403);
  await route(registrationView, "GET", undefined, viewer, 403);
  await route(windows, "PUT", selection, admin, 409);
  const hidden = await route(registrationView);
  await route(registration, "POST", {...request,revision:hidden.revision}, employee,409);
  await lock(true);
  const readonly = await route(registrationView, "GET", undefined, employee);
  assert.equal(readonly.opened,false);
  await route(registration,"POST",{...request,revision:readonly.revision}, employee,409);
  const may = "/months/2096-05/registrations";
  const entry = {day:"2096-05-12",employee_id:1,revision:0,code:"BKD"};
  await route(may,"POST",entry,employee);
  assert.equal((await route("/operations/2096-05/proposed?view=registration","GET",undefined,employee)).opened,true);
  await route(may,"POST",{...entry,revision:1,code:"DELETE"},employee);
  const report = await route(
    base + "/reports?month=2&group=SHIFT",
    "GET",
    undefined,
    employee,
  );
  assert.deepEqual(report.past, []);
  assert.deepEqual(report.future, report.annual);
  const person = report.future.find(p => p.employee_id === 1);
  assert.deepEqual([person.basic_work, person.counts.CT, person.shift_ot_minutes], [3, 1, 75]);
  assert.equal(report.totals.ct_runs, 1);
  assert.equal(report.details[0].note, "Training");
  await route(base + "/reports", "GET", undefined, viewer, 403);
  await route(base + "/statistics", "GET", undefined, employee, 403);
  await route("/events", "GET", undefined, viewer, 403);
  await route("/mail/history", "GET", undefined, employee, 403);
  assert.equal((await route("/mail/history"))[0].status, "sent");
  await route("/config", "GET", undefined, employee, 403);
  const config = (await route("/config")).workflows.annual.defaults;
  await route("/config/annual", "PUT", config);
  const policy = await route("/operations/policy");
  const shared = { headcount: 4, leaders: 0, partners: 2 };
  Object.assign(policy.proposed, shared, { staffing: "warn" });
  Object.assign(policy.official, shared, { staffing: "block" });
  for (const k of Object.keys(shared)) {
    const mismatch = { ...policy, proposed: { ...policy.proposed, [k]: 3 } };
    await route("/operations/policy", "PUT", mismatch, admin, 400);
  }
  assert.equal((await route("/operations/policy", "PUT", policy)).revision, 1);
  assert.deepEqual(await route("/operations/policy"), { ...policy, revision: 1 });
  await route("/operations/policy", "PUT", policy, admin, 409);
  const before = (await readYearContext(db, year)).generation;
  for (const method of ["GET", "PUT"]) {
    const req = new Request("https://example.invalid/api" + base + "/priority-inputs", { method });
    assert.equal(await catalogRoute(req, db, "test@example.invalid", admin, Response.json), null);
  }
  assert.equal((await readYearContext(db, year)).generation, before);
  const task = { employee_id: 1, day, minutes: 30, description: "Test" };
  const tasks = base + "/tasks";
  await route(tasks, "POST", task, viewer, 403);
  await route(tasks, "POST", { ...task, employee_id: 2 }, employee, 403);
  await route(tasks, "POST", task, employee);
  assert.equal(
    (await route(tasks, "GET", undefined, employee))[0].created_by,
    undefined,
  );
  const first = (await route(tasks))[0];
  assert.equal(
    (await readYearContext(db, year)).context.overtime_entries[0].external_key,
    "web-task-" + first.id,
  );
  assert.equal((await route(base + "/statistics"))[0].task_ot_minutes, 30);
  await route(tasks, "POST", { ...task, employee_id: 2 });
  assert.equal((await readYearContext(db, year)).generation, before + 1);
  const cancel = "/tasks/" + first.id + "/status";
  await route(cancel, "POST", { action: "cancelled" }, employee, 403);
  await route(cancel, "POST", { action: "cancelled" });
  await route(cancel, "POST", { action: "cancelled" });
  await route(cancel, "POST", { action: "confirmed" }, admin, 400);
  assert.deepEqual(
    (await readYearContext(db, year)).context.overtime_entries,
    [],
  );
  assert.equal((await readYearContext(db, year)).generation, before + 2);
  const calendar = {
    generation: before + 2,
    holidays: [{ day, name: "Test" }],
    core_days: [day],
    rules: {
      max_consecutive_nights: 2,
      max_consecutive_shift_days: 5,
      min_rest_hours: 12,
    },
  };
  await route(base + "/calendar", "PUT", calendar, admin, 409);
  const draft = makeDraftContext(2097);
  const { createYearContext } = await import("../src/repositories/context.js");
  await createYearContext(db, 2097, draft, admin);
  const url = "/years/2097/calendar";
  calendar.generation = (await route(url)).generation;
  calendar.holidays[0].day = calendar.core_days[0] = "2097-01-01";
  await route(url, "PUT", calendar);
  await route(url, "PUT", calendar, admin, 409);
  assert.deepEqual((await route(url)).core_days, calendar.core_days);
  assert.equal(
    (await readYearContext(db, 2097)).context.months["2097-12"].rules
      .min_rest_hours,
    12,
  );
  assert.ok((await route("/events")).some((e) => e.action === "Hủy OT"));
  await route(base+"/personnel-order","PUT",{expected:[1,2],order:[2,1]});
  await db.prepare(`UPDATE operation_months SET proposal=3,
    proposal_changes_json='{"2096-03-01":{"1":"DT"}}' WHERE month='2096-03'`).run();
  const filtered = await route(base + "/reports?employee=1");
  assert.equal(filtered.future.length, 1);
  assert.equal(filtered.future[0].counts.DT, 1);
  assert.equal(filtered.future[0].basic_work, 4);
  const sortedReport=await route(base+"/reports");
  assert.deepEqual(sortedReport.annual.map(r=>r.employee_id),[2,1]);
  assert.deepEqual(sortedReport.people.map(r=>r.id),[2,1]);
}

test("Stage migration preserves legacy edits and does not invent approval or registrations", t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const migrate = file => db.exec(readFileSync("migrations/" + file, "utf8"));
  for (const file of readdirSync("migrations").sort())
    if (file.endsWith(".sql") && file < "0016") migrate(file);
  db.exec(`
    INSERT INTO month_versions VALUES (1,'2096-02','test','{}','2096-01-01','test');
    INSERT INTO jobs(workflow,year,month,status,actor,created_at,request_json,source_generation,result_id)
      VALUES ('repair',2096,'2096-02','succeeded','test','2096-01-01','{}',1,1);
    INSERT INTO operation_months(month,current,baseline,official_changes_json)
      VALUES ('2096-02',1,1,'{"2096-02-10":{"1":"CT"}}');
  `);
  migrate("0016_schedule_stages.sql");
  const stages = db.prepare("SELECT * FROM schedule_stages ORDER BY id").all();
  assert.deepEqual(stages.map(s => s.stage), ["REPAIR","PUBLISH_2"]);
  assert.ok(stages.every(s => s.version_id === 1 && JSON.parse(s.metadata_json).legacy));
  const op = db.prepare("SELECT * FROM operation_months").get();
  assert.equal(op.active_stage_id, stages[1].id);
  assert.equal(JSON.parse(op.official_changes_json)["2096-02-10"][1],"CT");
  assert.throws(() => db.exec("INSERT INTO schedule_stages(month,stage,version_id) VALUES('2096-02','PUBLISH_2',1)"), /UNIQUE/);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
});
