import { publishFirst } from "./isolated-site.js";
import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { isolatedSite } from "./isolated-site.js";
import { planningUi } from "../../frontend/tests/planning.mjs";
const year = 2027;
const py = promisify(execFile);
test(
  "Worker HTTP + local D1 + Python OR-Tools, five workflows",
  { timeout: 420000 },
  async (t) => {
    const { db, client, origin, tokens } = await isolatedSite(t);
    const api = await client("admin"),
      employee = await client("employee"),
      solver = await client("solver");
    // Retained V8 rows must never influence a new job.
    await db.prepare("INSERT INTO priority_inputs VALUES(?, 1, ?)")
      .bind(year, JSON.stringify({ announced_days: ["2027-01-01"], preferences: [],
        planned_use: [{ month: "2027-12", employee_id: 1, minutes: 30 }] })).run();
    await employee("/jobs", { year, workflow: "annual" }, 403);
    await api("/solver/claim", {}, 403);
    const first = await api("/jobs", { year, workflow: "annual" }, 202);
    await api("/jobs", { year, workflow: "annual" }, 409);
    await solver("/solver/claim", {});
    await api("/jobs/" + first.id + "/cancel", {});
    assert.equal(
      (await solver("/solver/" + first.id + "/heartbeat", {})).running,
      false,
    );
    await solver(
      "/solver/" + first.id + "/finish",
      { failure: "invalid" },
      409,
    );
    const configs = (await api("/config")).workflows;
    const ui = await planningUi(origin, tokens.admin);
    t.after(() => ui.close());
    async function run(w, options = {}) {
      const params = configs[w].defaults.parameters;
      for (const [key, value] of Object.entries({
        month_time_limit: 15,
        stage_time_limit: 1,
        time_limit: 35,
        stage_seconds: 2,
        seed_seconds: 3,
        hard_seconds: 10,
        warm_start_seconds: 3,
        ot_seed_seconds: 3,
      })) {
        if (key in params) params[key] = value;
      }
      const order = [
        w === "annual"
          ? "NIGHT_MONTH"
          : w === "tet_repair"
            ? "TET_CORE_FAIR"
            : "STABILITY",
      ];
      await api("/config/" + w, { parameters: params, order }, 200, "PUT");
      const id = await ui.start(w, options);
      const path = "/jobs/" + id;
      const job = await db.prepare("SELECT request_json FROM jobs WHERE id=?").bind(id).first();
      assert.deepEqual(Object.keys(JSON.parse(job.request_json)).sort(), ["config", "options"]);
      console.log(w, "queued");
      await py("python", ["-B", "../solver/runner.py", "--url", origin, "--once"], {
        env: { ...process.env, AUTOSHIFT_ACCESS_JWT: tokens.solver },
        timeout: 260000,
        windowsHide: true,
      });
      const result = await api(path);
      assert.equal(result.status, "succeeded", result.log);
      assert.equal(result.report.validation.valid, true);
      const audit = await api(path + "/audit");
      assert.equal(audit.workflow, w);
      console.log(
        w,
        result.report.target_status,
        result.report.solver_status,
        result.report.changed_cells,
      );
      const month = options.month ?? "2027-12";
      const preview = await api("/months/" + month + "?job_id=" + id);
      assert.ok(Object.keys(preview.schedule).length >= 28);
      if (!options.month) {
        await ui.apply(id);
        await api(path + "/apply", {}, 409);
        assert.equal(
          (await api("/years/2027")).months.filter((m) => m.planned).length,
          12,
        );
      }
      return { id, preview };
    }
    await api("/years/2027/personnel", {
      employee_id: 88, name: "Test", job_title: "", email: "", role: "OTHER",
      effective_from: "2027-03-01", notify_all_swaps: false, leader: false, can_night: false,
      can_morning: false, can_afternoon: false, admin_support: false, admin_holiday_support: false,
    }, 201);
    await run("annual");
    assert.equal((await api("/months/2027-03")).schedule["2027-03-12"][88], "T");
    await run("year_balance", { start_month: 12 });
    const preceding = (await api("/months/2027-11")).schedule;
    const directory = "/years/2027/personnel";
    const people = await api(directory + "?month=2027-12");
    const december = (await api("/months/2027-12")).schedule;
    const person = people.people.find(
      (p) =>
        p.role === "SHIFT" &&
        !p.leader &&
        p.can_night &&
        Object.values(december).some((day) => day[p.id] === "1"),
    );
    assert.ok(person);
    const {
      name,
      email,
      job_title,
      profile_revision,
      notify_all_swaps,
      role,
      leader,
      can_morning,
      can_afternoon,
      admin_support,
      admin_holiday_support,
    } = person;
    const edit = await api(
      directory + "/" + person.id,
      {
        generation: people.generation,
        profile: { name, email, job_title, profile_revision, notify_all_swaps },
        staffing: {
          effective_from: "2027-12-01",
          role,
          leader,
          can_night: false,
          can_morning,
          can_afternoon,
          admin_support,
          admin_holiday_support,
        },
      },
      200,
      "PATCH",
    );
    assert.equal(edit.schedule, "pending");
    assert.deepEqual((await api("/months/2027-12")).schedule, december);
    await api(
      "/jobs",
      { year, workflow: "year_balance", start_month: 12 },
      409,
    );
    await run("replan", { effective_from: "2027-12-01", staff_per_shift: 3 });
    assert.deepEqual((await api("/months/2027-11")).schedule, preceding);
    assert.ok(
      Object.values((await api("/months/2027-12")).schedule).every(
        (day) => day[person.id] !== "1",
      ),
    );
    assert.equal((await api(directory + "?month=2027-12")).pending.length, 0);
    const month = "2027-03",
      path = "/months/" + month,
      day = month + "-12";
    const before = await api(path);
    assert.equal(before.employees.at(-1).role, "OTHER");
    const other = before.statistics.find(p => p.employee_id === 88);
    assert.equal(other.basic_work, 23);
    assert.equal(other.q, 23);
    assert.equal(other.shift_ot_minutes, 0);
    const report = await api("/years/2027/reports");
    assert.ok(report.annual.find(p => p.employee_id === 88).basic_work > 23);
    const id = Number(
      Object.keys(before.schedule[day]).find(
        (i) =>
          before.schedule[day][i] === "OFF" &&
          before.employees.some(
            (p) => p.id === Number(i) && p.role === "SHIFT",
          ),
      ),
    );
    assert.ok(id);
    await api(path + "/registrations", {
      day,
      employee_id: id,
      code: "BKD",
      revision: before.state.operation_revision,
    });
    const abroadId=before.employees.find(p=>p.role==="ADMIN" && before.schedule[day][p.id]==="T")?.id;
    assert.ok(abroadId);
    await api(path + "/registrations", {
      day, employee_id:abroadId, code:"CT", abroad:true, note:"Training",
      revision:(await api(path)).state.operation_revision,
    });
    const tDay = month + "-19";
    const tId = before.employees.find(p => p.role === "SHIFT" && p.id !== id && !p.leader &&
      ["1","2","3"].includes(before.schedule[tDay][p.id])).id;
    const registerT = async code => api(path + "/registrations", {
      day:tDay, employee_id:tId, code, revision:(await api(path)).state.operation_revision,
    });
    await registerT("T");
    const repair = await run("repair", { month });
    assert.equal(repair.preview.schedule[tDay][tId],"T");
    assert.equal(repair.preview.statistics_warning,"");
    const creditT = repair.preview.statistics.find(p=>p.employee_id===tId);
    assert.equal(creditT.counts.T,1);
    assert.equal(creditT.basic_work,creditT.counts[1]+creditT.counts[2]+creditT.counts[3]+1);
    assert.equal(repair.preview.registrations.find(r=>r.employee_id===tId && r.day===tDay).abroad,null);
    for (const p of before.employees.filter(p=>p.role==="SHIFT"))
      for (const [date,row] of Object.entries(repair.preview.schedule))
        if (row[p.id]==="T") assert.ok(date===tDay && p.id===tId);
    const stages = () => db.prepare(`SELECT id,stage,source_id,version_id,recalled_at
      FROM schedule_stages WHERE month=? ORDER BY id`).bind(month).all().then(r => r.results);
    const [input, output] = await stages();
    assert.equal(input.stage,"REGISTRATION");
    assert.equal(input.version_id,before.version_id);
    assert.equal(output.source_id,input.id);
    assert.equal(output.version_id,repair.preview.version_id);
    assert.equal(repair.preview.registration_snapshot,true);
    assert.equal(repair.preview.schedule[day][88], "T");
    assert.equal(repair.preview.schedule[day][id], "BKD");
    assert.equal((await api(path)).schedule[day][id], "OFF");
    const action = {
      action: "preview",
      expected_job_id: repair.id,
      revision: repair.preview.state.operation_revision,
    };
    await api(path + "/action", action);
    assert.equal((await api(path)).schedule[day][id], "BKD");
    assert.deepEqual(
      (await api("/operations/" + month + "/official")).schedule,
      {},
    );
    const ops = "/operations/" + month;
    const screen = name => api(ops + "/proposed?view=" + name);
    assert.deepEqual((await screen("optimized")).schedule,repair.preview.schedule);
    assert.equal((await screen("registration")).registrations.find(r => r.employee_id === id).code,"BKD");
    assert.equal((await api(path + "?view=year&job_id=" + repair.id)).schedule[day][id],"OFF");
    await employee(ops + "/proposed?view=first",undefined,403);
    const publish = {
      revision: (await api(path)).state.operation_revision,
      preview: true,
      accept: false,
    };
    await employee(ops + "/publish", publish, 403);
    await api(ops + "/publish", publish, 409);
    publish.revision = await publishFirst(api, ops, publish.revision);
    await api("/jobs", { workflow: "repair", month, year }, 409);
    await api(path + "/registrations", {day, employee_id:id, code:"DELETE", revision:publish.revision},409);
    assert.equal((await screen("first")).abroad[day + ":" + abroadId],true);
    const firstStage = (await stages()).at(-1);
    assert.equal(firstStage.source_id,output.id);
    const checks = await api(ops + "/publish", publish);
    assert.ok(!checks.issues.some((i) => i.level === "block"));
    assert.deepEqual((await api(ops + "/official")).schedule, {});
    await api(ops + "/publish", { ...publish, preview: false, accept: true });
    const official = await api(ops + "/official");
    const published = (await stages()).at(-1);
    assert.equal(published.stage,"PUBLISH_2");
    assert.equal(published.source_id,firstStage.id);
    assert.equal(published.version_id,official.version_id);
    assert.equal(official.schedule[day][id], "BKD");
    assert.equal(official.schedule[tDay][tId],"T");
    assert.equal(official.schedule[day][abroadId],"CT");
    assert.equal(official.abroad[day+":"+abroadId],true);
    assert.ok((await api("/work-events")).events.some(e=>e.name==="Training" && e.abroad));
    await api("/jobs", { workflow: "repair", month, year }, 409);
    await api(ops + "/official/edit", {
      revision: official.revision, accept: true, cells: [{day,employee_id:88,code:"1,3"}],
    });
    const training = await api(ops + "/official");
    assert.equal((await screen("final")).schedule[day][88],"T");
    assert.equal((await screen("second")).version_id,published.version_id);
    assert.equal((await screen("final")).version_id,published.version_id);
    assert.equal(await db.prepare("SELECT stage_id FROM operation_events WHERE month=? ORDER BY id DESC LIMIT 1")
      .bind(month).first("stage_id"),published.id);
    assert.deepEqual(training.checks, official.checks);
    const trainingMonth = await api(path);
    assert.equal(trainingMonth.schedule[day][88],"1,3");
    const credit = trainingMonth.statistics.find(p=>p.employee_id===88);
    assert.equal(credit.basic_work,24);
    assert.equal(credit.counts[1],1);
    assert.equal(credit.counts[3],1);
    assert.equal(credit.shift_ot_minutes,0);
    const annual = (await api("/years/2027/reports")).annual.find(p=>p.employee_id===88);
    assert.equal(annual.basic_work,report.annual.find(p=>p.employee_id===88).basic_work+1);
    await api(ops + "/recall", { revision: training.revision, keep: true });
    assert.ok((await stages()).at(-1).recalled_at);
    const frozen = JSON.parse(await db.prepare("SELECT metadata_json FROM schedule_stages WHERE id=?")
      .bind(published.id).first("metadata_json"));
    assert.equal(frozen.abroad[day + ":" + abroadId],true);
    assert.equal(frozen.notes[day + ":" + abroadId],"Training");
    assert.equal(frozen.at_recall.other[day + ":88"].code,"1,3");
    assert.equal((await api(ops + "/proposed?view=second")).phase, "swap");
    await api(ops + "/recall-first", {revision:(await api(ops + "/proposed")).revision,keep:true});
    assert.equal(await db.prepare("SELECT active_stage_id FROM operation_months WHERE month=?")
      .bind(month).first("active_stage_id"),output.id);
    await api(path + "/action", {
      action: "withdraw",
      revision: (await api(path)).state.operation_revision,
    });
    assert.equal((await api(path)).schedule[day][id], "OFF");
    await run("tet_repair", { month: "2027-02" });
    const stale = await api("/jobs", { year, workflow: "repair", month }, 202);
    await api(path + "/registrations", {
      day,
      employee_id: id,
      code: "DT",
      note: "Test",
      revision: (await api(path)).state.operation_revision,
    });
    await solver("/solver/claim", {}, 409);
    assert.equal((await api("/jobs/" + stale.id)).status, "failed");
    assert.equal((await stages()).length,4);
    const historical = await api(path + "?job_id=" + repair.id);
    assert.equal(historical.registrations.find(r => r.employee_id === id).code,"BKD");
    assert.equal(historical.registrations.find(r => r.employee_id === abroadId).abroad,1);
    assert.equal((await api(path)).registrations.find(r => r.employee_id === id).code,"DT");
    assert.equal((await api(path)).schedule[day][id], "OFF");
    await registerT("DELETE");
    const rerun = await run("repair", {month});
    assert.notEqual(rerun.preview.schedule[tDay][tId],"T");
    assert.equal(rerun.preview.registrations.find(r => r.employee_id === id).code,"DT");
    assert.deepEqual((await api(path + "?job_id=" + repair.id)).registrations,historical.registrations);
    const chain = await stages();
    assert.equal(chain.length,6);
    assert.equal(chain[5].source_id,chain[4].id);
    const snapshot = "/years/2027/snapshot";
    await employee(snapshot, undefined, 403);
    await api(snapshot, undefined, 409);
    const verify = await api(snapshot + "/verify", {}, 202);
    await py("python", ["-B", "../solver/runner.py", "--url", origin, "--once"], {
      env: { ...process.env, AUTOSHIFT_ACCESS_JWT: tokens.solver },
      timeout: 60000,
      windowsHide: true,
    });
    assert.equal((await api("/jobs/" + verify.id)).status, "succeeded");
    const saved = await api(snapshot);
    assert.equal(Object.keys(saved.schedule).length, 365);
    await api(snapshot, saved, 409);
    const target = await isolatedSite(t, null, false);
    const targetApi = await target.client("admin");
    async function upload(data, status) {
      const pending = await targetApi(snapshot, data, 202);
      await py(
        "python",
        ["-B", "../solver/runner.py", "--url", target.origin, "--once"],
        {
          env: { ...process.env, AUTOSHIFT_ACCESS_JWT: target.tokens.solver },
          timeout: 60000,
          windowsHide: true,
        },
      );
      assert.equal((await targetApi("/jobs/" + pending.id)).status, status);
    }
    await upload({ ...saved, schedule: { "2027-01-01": {} } }, "failed");
    await targetApi("/years/2027", undefined, 404);
    await upload(saved, "succeeded");
    const restored = await targetApi(snapshot);
    assert.deepEqual(restored.schedule, saved.schedule);
    assert.deepEqual(restored.context, saved.context);
    assert.equal((await targetApi("/years/2027")).demo, true);
    console.log("Validated JSON round trip PASS");
  },
);
