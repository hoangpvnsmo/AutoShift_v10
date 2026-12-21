import { isolatedSite } from "./isolated-site.js";
import test from "node:test";
import assert from "node:assert/strict";
import { localD1 } from "./local-d1.js";

import {
  createYearContext,
  readYearContext,
} from "../src/repositories/context.js";

import { createDraftPersonnel } from "../src/repositories/personnel.js";

import {
  savePersonnelEdit,
  cancelPendingChange,
} from "../src/repositories/personnel-edit.js";

import { makeDraftContext } from "../src/services/years.js";
import { createAccount, updateAccount } from "../src/repositories/accounts.js";

import { parseNewAccount, parseAccountEdit } from "../src/services/accounts.js";
import { findActiveUser } from "../src/auth/users.js";
const year = 2099;
const id = 1;

const actor = {
  id: 1,
  username: "test-admin",
};

const person = {
  employee_id: id,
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
  effective_from: "2099-01-01",
};

const staffing = {
  effective_from: "2099-07-01",
  role: "SHIFT",
  leader: true,
  can_night: false,
  can_morning: true,
  can_afternoon: true,
  admin_support: false,
  admin_holiday_support: false,
};

test("D1 personnel edit integration", async (t) => {
  const db = await localD1(t);

  // Create synthetic year and employee
  await createYearContext(db, year, makeDraftContext(year), actor);

  const created = await createDraftPersonnel(db, year, person, actor);

  assert.equal(created.status, "ok");

  async function snapshot() {
    const ctx = await readYearContext(db, year);

    const profile = await db
      .prepare(
        `
      SELECT * FROM employee_profiles
      WHERE year = ? AND employee_id = ?
    `,
      )
      .bind(year, id)
      .first();

    const events = await db
      .prepare(
        `
      SELECT COUNT(*) AS total FROM events
    `,
      )
      .first();

    return {
      generation: ctx.generation,
      context: ctx.context,
      profile,
      events: events.total,
    };
  }

  function profileFrom(s, changes = {}) {
    return {
      name: s.profile.name,
      email: s.profile.email,
      job_title: s.profile.job_title,
      notify_all_swaps: Boolean(s.profile.notify_all_swaps),
      profile_revision: s.profile.profile_revision,
      ...changes,
    };
  }

  async function save(s, changes = {}, staff = null) {
    return savePersonnelEdit(
      db,
      year,
      id,
      profileFrom(s, changes),
      staff,
      s.generation,
      actor,
    );
  }

  // 1. Profile-only edit
  const s0 = await snapshot();

  const r1 = await save(s0, {
    name: "Test B",
  });

  assert.equal(r1.status, "ok");
  assert.equal(r1.profile, true);
  assert.equal(r1.schedule, "unchanged");

  const s1 = await snapshot();

  assert.equal(s1.generation, s0.generation);
  assert.equal(s1.profile.name, "Test B");

  assert.equal(s1.profile.profile_revision, s0.profile.profile_revision + 1);

  // 2. Staffing-only edit
  const r2 = await save(s1, {}, staffing);

  assert.equal(r2.status, "ok");
  assert.equal(r2.schedule, "applied");

  const s2 = await snapshot();

  assert.equal(s2.generation, s1.generation + 1);

  assert.equal(s2.context.staff["2099-06-30"][id].can_night, true);

  assert.equal(s2.context.staff["2099-07-01"][id].can_night, false);

  // 3. Combined edit
  const nextStaffing = {
    ...staffing,
    effective_from: "2099-10-01",
    can_morning: false,
  };

  const r3 = await save(s2, { job_title: "Test Operator" }, nextStaffing);

  assert.equal(r3.status, "ok");
  assert.equal(r3.profile, true);
  assert.equal(r3.schedule, "applied");

  const s3 = await snapshot();

  assert.equal(s3.profile.job_title, "Test Operator");
  assert.equal(s3.generation, s2.generation + 1);

  assert.equal(s3.context.staff["2099-10-01"][id].can_morning, false);

  // 4. No changes
  const r4 = await save(s3, {}, nextStaffing);

  assert.equal(r4.status, "ok");
  assert.equal(r4.profile, false);
  assert.equal(r4.schedule, "unchanged");

  assert.deepEqual(await snapshot(), s3);

  // 5. Reject stale version
  const r5 = await save(s0, {
    name: "Old data",
  });

  assert.equal(r5.status, "conflict");
  assert.deepEqual(await snapshot(), s3);

  // 6. Force a failure during audit insertion
  await db
    .prepare(
      `
    CREATE TRIGGER test_abort_edit
    BEFORE INSERT ON events
    BEGIN
      SELECT RAISE(ABORT, 'Forced test failure');
    END
  `,
    )
    .run();

  await assert.rejects(
    save(
      s3,
      { name: "Must not be saved" },
      {
        ...nextStaffing,
        effective_from: "2099-12-01",
        can_afternoon: false,
      },
    ),
  );

  // All modifications must be rolled back
  assert.deepEqual(await snapshot(), s3);

  const guard = await db
    .prepare(
      `
    SELECT COUNT(*) AS total FROM write_guard
  `,
    )
    .first();

  assert.equal(guard.total, 0);

  // Remove forced failure trigger
  await db
    .prepare(
      `
  DROP TRIGGER test_abort_edit
`,
    )
    .run();

  // Simulate an existing Annual in temporary D1
  await db
    .prepare(
      `
  UPDATE years
  SET base_revision_id = 9001,
      current_revision_id = 9001
  WHERE year = ?
`,
    )
    .bind(year)
    .run();

  const s4 = await snapshot();

  // 7. Save pending change after Annual
  const pendingStaffing = {
    ...nextStaffing,
    effective_from: "2099-12-01",
    can_afternoon: false,
  };

  const r6 = await save(s4, { name: "Test Pending" }, pendingStaffing);

  assert.equal(r6.status, "ok");
  assert.equal(r6.schedule, "pending");

  const s5 = await snapshot();

  assert.deepEqual(s5.context, s4.context);
  assert.equal(s5.generation, s4.generation + 1);
  assert.equal(s5.profile.name, "Test Pending");

  async function pendingRows() {
    const result = await db
      .prepare(
        `
    SELECT * FROM personnel_changes
    WHERE year = ? AND employee_id = ?
      AND state = 'pending'
  `,
      )
      .bind(year, id)
      .all();

    return result.results;
  }

  const pending = await pendingRows();

  assert.equal(pending.length, 1);

  const changeId = pending[0].id;

  assert.equal(JSON.parse(pending[0].payload_json).can_afternoon, false);

  // 8. Repeating the same change is safe
  const repeated = await save(s5, {}, pendingStaffing);

  assert.equal(repeated.schedule, "pending");
  assert.deepEqual(await snapshot(), s5);
  assert.equal((await pendingRows()).length, 1);

  // 9. Update existing pending change
  const revisedStaffing = {
    ...pendingStaffing,
    leader: false,
  };

  const revised = await save(s5, {}, revisedStaffing);

  assert.equal(revised.schedule, "pending");

  const s6 = await snapshot();

  assert.equal(s6.generation, s5.generation + 1);
  assert.deepEqual(s6.context, s5.context);

  const revisedRows = await pendingRows();

  assert.equal(revisedRows.length, 1);
  assert.equal(revisedRows[0].id, changeId);

  // 10. Cancel pending change
  const cancelled = await cancelPendingChange(db, changeId, actor);

  assert.equal(cancelled.status, "ok");
  assert.equal((await pendingRows()).length, 0);

  const s7 = await snapshot();

  assert.equal(s7.generation, s6.generation + 1);
  assert.equal(s7.events, s6.events + 1);

  assert.deepEqual(s7.context, s6.context);
  assert.deepEqual(s7.profile, s6.profile);

  // 11. Cannot cancel twice
  const duplicateCancel = await cancelPendingChange(db, changeId, actor);

  assert.equal(duplicateCancel.status, "missing");
  assert.deepEqual(await snapshot(), s7);
  // 12. Standalone personnel integration
  {
    const testYear = 2098;

    await createYearContext(db, testYear, makeDraftContext(testYear), actor);

    // Create three independent personnel profiles
    for (const employeeId of [2, 3, 4]) {
      const result = await createDraftPersonnel(
        db,
        testYear,
        {
          ...person,
          employee_id: employeeId,
          name: `Test ${employeeId}`,
          role: "INACTIVE",
          effective_from: "2098-01-01",
        },
        actor,
      );

      assert.equal(result.status, "ok");
    }

    async function readProfile(employeeId) {
      return db
        .prepare(
          `
      SELECT * FROM employee_profiles
      WHERE year = ? AND employee_id = ?
    `,
        )
        .bind(testYear, employeeId)
        .first();
    }

    async function activate(employeeId, role, effectiveFrom = "2098-07-01") {
      const p = await readProfile(employeeId);
      const ctx = await readYearContext(db, testYear);

      return savePersonnelEdit(
        db,
        testYear,
        employeeId,
        {
          name: p.name,
          email: p.email,
          job_title: p.job_title,
          notify_all_swaps: Boolean(p.notify_all_swaps),
          profile_revision: p.profile_revision,
        },
        {
          ...staffing,
          role,
          effective_from: effectiveFrom,
          admin_support: role === "ADMIN",
        },
        ctx.generation,
        actor,
      );
    }

    // Standalone -> SHIFT
    const shift = await activate(2, "SHIFT");

    assert.equal(shift.schedule, "applied");
    assert.equal((await readProfile(2)).standalone, 0);

    const shiftCtx = await readYearContext(db, testYear);

    assert.equal(shiftCtx.context.staff["2098-06-30"][2], undefined);

    assert.equal(shiftCtx.context.staff["2098-07-01"][2].role, "SHIFT");

    const earlier = await activate(2, "SHIFT", "2098-06-01");
    assert.equal(earlier.schedule, "applied");
    const moved = await readYearContext(db, testYear);
    assert.equal(moved.generation, shiftCtx.generation + 1);
    assert.equal(moved.context.staff["2098-05-31"][2], undefined);
    assert.equal(moved.context.staff["2098-06-01"][2].role, "SHIFT");
    assert.equal(moved.context.staff["2098-06-30"][2].employee_id, 2);

    // Standalone -> ADMIN
    const admin = await activate(3, "ADMIN");

    assert.equal(admin.schedule, "applied");
    assert.equal((await readProfile(3)).standalone, 0);

    const adminCtx = await readYearContext(db, testYear);

    assert.equal(adminCtx.context.staff["2098-06-30"][3].role, "INACTIVE");

    assert.equal(adminCtx.context.staff["2098-07-01"][3].role, "ADMIN");

    // Simulate existing Annual
    await db
      .prepare(
        `
    UPDATE years
    SET base_revision_id = 9002,
        current_revision_id = 9002
    WHERE year = ?
  `,
      )
      .bind(testYear)
      .run();

    const before = await readYearContext(db, testYear);

    // Standalone waits for Replan
    const waiting = await activate(4, "SHIFT");

    assert.equal(waiting.schedule, "pending");
    assert.equal((await readProfile(4)).standalone, 1);

    const after = await readYearContext(db, testYear);

    assert.deepEqual(after.context, before.context);
    assert.equal(after.generation, before.generation + 1);

    // Cancel pending activation
    const pendingChange = await db
      .prepare(
        `
    SELECT id FROM personnel_changes
    WHERE year = ? AND employee_id = 4
      AND state = 'pending'
  `,
      )
      .bind(testYear)
      .first();

    assert.ok(pendingChange);

    const cancelled = await cancelPendingChange(db, pendingChange.id, actor);

    assert.equal(cancelled.status, "ok");
    assert.equal((await readProfile(4)).standalone, 1);

    const final = await readYearContext(db, testYear);

    assert.deepEqual(final.context, before.context);
    assert.equal(final.generation, after.generation + 1);
  }

  // 13. Account integration
  {
    const testYear = 2097;
    const employeeId = 10;

    await createYearContext(db, testYear, makeDraftContext(testYear), actor);

    // Create personnel with notification email
    const created = await createDraftPersonnel(
      db,
      testYear,
      {
        ...person,
        employee_id: employeeId,
        name: "Test Account",
        email: "notification@example.com",
        effective_from: "2097-01-01",
      },
      actor,
    );

    assert.equal(created.status, "ok");

    const account = parseNewAccount({
      username: "test-account",
      name: "Test Account",
      access_email: "login@example.com",
      role: "employee",
      year: testYear,
      employee_id: employeeId,
    });

    // Create account
    const result = await createAccount(db, account, actor);

    assert.equal(result.status, "ok");

    const userId = result.account.id;

    // Check login identity
    const user = await findActiveUser(db, "login@example.com");

    assert.equal(user.id, userId);
    assert.equal(user.employee_id, employeeId);

    // Notification email is not a login identity
    assert.ok(!(await findActiveUser(db, "notification@example.com")));

    // Check notification email remains unchanged
    const profile = await db
      .prepare(
        `
    SELECT email FROM employee_profiles
    WHERE year = ? AND employee_id = ?
  `,
      )
      .bind(testYear, employeeId)
      .first();

    assert.equal(profile.email, "notification@example.com");

    const before = await db
      .prepare(
        `
    SELECT COUNT(*) AS total FROM events
  `,
      )
      .first();

    // Reject duplicate username, email and employee ID
    for (const invalid of [
      {
        ...account,
        role: "viewer",
        employee_id: null,
        access_email: "other@example.com",
      },
      {
        ...account,
        username: "duplicate-email",
        role: "viewer",
        employee_id: null,
      },
      {
        ...account,
        username: "duplicate-employee",
        access_email: "duplicate@example.com",
      },
      {
        ...account,
        username: "missing-employee",
        access_email: "missing@example.com",
        employee_id: 999999,
      },
    ]) {
      const rejected = await createAccount(db, parseNewAccount(invalid), actor);

      assert.equal(rejected.status, "conflict");
    }

    // Failed requests must not create audit records
    const after = await db
      .prepare(
        `
    SELECT COUNT(*) AS total FROM events
  `,
      )
      .first();

    assert.equal(after.total, before.total);

    // Transaction guard must be empty
    const guard = await db
      .prepare(
        `
    SELECT COUNT(*) AS total FROM write_guard
  `,
      )
      .first();

    assert.equal(guard.total, 0);

    // Simulate account deactivation
    await db
      .prepare(
        `
    UPDATE users SET active = 0 WHERE id = ?
  `,
      )
      .bind(userId)
      .run();

    assert.ok(!(await findActiveUser(db, "login@example.com")));
    // Create an active administrator for testing
    await db
      .prepare(
        `
  INSERT INTO users (
    username, name, access_email, role, active
  )
  VALUES (?, ?, ?, 'admin', 1)
`,
      )
      .bind("edit-admin", "Test Admin", "admin@example.com")
      .run();

    const adminActor = await findActiveUser(db, "admin@example.com");

    async function readAccount(id) {
      return db
        .prepare(
          `
    SELECT name, access_email, active
    FROM users WHERE id = ?
  `,
        )
        .bind(id)
        .first();
    }

    async function editAccount(id, changes) {
      const expected = await readAccount(id);

      return updateAccount(
        db,
        id,
        parseAccountEdit({
          ...expected,
          ...changes,
          expected,
        }),
        adminActor,
      );
    }

    // Change login email and reactivate account
    const edited = await editAccount(userId, {
      access_email: "new-login@example.com",
      active: 1,
    });

    assert.equal(edited.status, "ok");
    assert.equal(edited.changed, true);

    assert.ok(await findActiveUser(db, "new-login@example.com"));

    assert.ok(!(await findActiveUser(db, "login@example.com")));

    // Reject duplicate email
    const duplicate = await editAccount(userId, {
      access_email: "admin@example.com",
    });

    assert.equal(duplicate.status, "conflict");

    // Prevent administrator self-lockout
    const selfLock = await editAccount(adminActor.id, {
      active: 0,
    });

    assert.equal(selfLock.status, "forbidden");

    // Prevent administrator changing own login email
    const selfEmail = await editAccount(adminActor.id, {
      access_email: "other-admin@example.com",
    });

    assert.equal(selfEmail.status, "forbidden");

    // Lock employee account
    const locked = await editAccount(userId, {
      active: 0,
    });

    assert.equal(locked.status, "ok");

    assert.ok(!(await findActiveUser(db, "new-login@example.com")));

    // Notification email must remain unchanged
    const contact = await db
      .prepare(
        `
  SELECT email FROM employee_profiles
  WHERE year = ? AND employee_id = ?
`,
      )
      .bind(testYear, employeeId)
      .first();

    assert.equal(contact.email, "notification@example.com");
  }
});


test("Personnel and Access accounts save atomically without a manual username or link", async (t) => {
  const { db, client } = await isolatedSite(t, null, false);
  const admin = await client("admin");
  const employee = await client("employee");
  await createYearContext(db, year, makeDraftContext(year), actor);
  const url = "/years/" + year + "/personnel";
  const account = { access_email: "Login@example.invalid", role: "employee", active: 1 };
  const create = { ...person, role: "INACTIVE", email: "notify@example.invalid", account };
  await employee(url, create, 403);
  await admin(url, { ...create, account: { ...account, employee_id: 42 } }, 400);
  await admin(url, create, 201);
  const data = await admin(url);
  const linked = data.accounts.find(a => a.employee_id === id);
  assert.match(linked.username, /^[a-f0-9-]{36}$/);
  assert.equal(linked.access_email, "login@example.invalid");
  assert.equal(linked.name, person.name);
  assert.equal(data.people[0].email, create.email);
  await admin(url, { ...create, employee_id: 2 }, 409);
  assert.equal((await admin(url)).people.length, 1);
  const profile = { name: person.name, job_title: "", email: create.email,
    notify_all_swaps: false, profile_revision: data.people[0].profile_revision };
  const update = { profile, generation: data.generation, staffing: null,
    account: { ...account, expected: linked, role: "viewer", active: 0 } };
  const path = url + "/" + id;
  await employee(path, update, 403, "PATCH");
  await admin(path, { ...update, profile: { ...profile, job_title: "Rollback" },
    account: { ...update.account, access_email: "admin@example.invalid" } }, 409, "PATCH");
  assert.equal((await admin(url)).people[0].job_title, "");
  await admin(path, update, 200, "PATCH");
  const after = await admin(url);
  assert.equal(after.generation, data.generation);
  assert.equal(after.people[0].profile_revision, profile.profile_revision);
  const saved = after.accounts.find(a => a.id === linked.id);
  assert.equal(saved.role, "viewer");
  assert.equal(saved.active, 0);
  assert.equal(saved.username, linked.username);
  assert.equal(await findActiveUser(db, linked.access_email), null);
  await admin(path, update, 409, "PATCH");
  const independent = await admin("/accounts", { name: "Independent", year,
    access_email: "viewer@example.invalid", role: "viewer" }, 201);
  assert.equal(independent.account.employee_id, null);
  assert.notEqual(independent.account.username, linked.username);
  await admin("/accounts/" + independent.account.id, {
    name: independent.account.name,
    access_email: independent.account.access_email,
    active: 1,
    role: "admin",
    expected: independent.account,
  }, 200, "PATCH");
  assert.equal((await findActiveUser(db, "viewer@example.invalid")).role, "admin");
  const meAccount = data.accounts.find(a => a.username === "admin");
  await admin("/accounts/" + meAccount.id, {
    name: meAccount.name,
    access_email: meAccount.access_email,
    active: 1,
    role: "viewer",
    expected: meAccount,
  }, 403, "PATCH");
  await admin("/accounts/" + linked.id, { name: saved.name, access_email: saved.access_email,
    active: 1, expected: saved }, 409, "PATCH");
  await createYearContext(db, year - 1, makeDraftContext(year - 1), actor);
  await admin("/years/2098/personnel", { ...person, name: "Different", role: "INACTIVE",
    effective_from: "2098-01-01" }, 409);
  const me = data.accounts.find(a => a.username === "admin");
  await admin(path, { ...update, account: { ...update.account, expected: me } }, 400, "PATCH");
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM events WHERE action=?")
    .bind("Cập nhật tài khoản").first()).n, 2);
  await admin(url, { ...create, employee_id: 2, name: "Later", account: undefined }, 201);
  const later = await admin(url);
  const profile2 = { ...profile, name: "New name", job_title: "Test",
    profile_revision: later.people.find(p => p.id === 2).profile_revision };
  await admin(url + "/2", { generation: later.generation, profile: profile2, staffing: null,
    account: { ...account, access_email: "later@example.invalid" } }, 200, "PATCH");
  const added = await findActiveUser(db, "later@example.invalid");
  assert.equal(added.name, profile2.name);
  assert.equal(added.employee_id, 2);
  const final = await admin(url);
  assert.equal(final.generation, later.generation);
  assert.equal(final.people.find(p => p.id === 2).profile_revision, profile2.profile_revision + 1);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM write_guard").first()).n, 0);
});

test("Permanent identity across years, login, event membership and optimistic edits", async t => {
  const { db,client }=await isolatedSite(t,null,false);
  const api=await client("admin");
  const first="/years/2098/personnel", next="/years/2099/personnel";
  for(const y of [2098,2099]) await createYearContext(db,y,makeDraftContext(y),actor);
  const input={...person,role:"OTHER",job_title:"A"};
  const account={access_email:"stable@example.invalid",role:"employee",active:1};
  await api(first,{...input,effective_from:"2098-01-01",account},201);
  const directory=await api(next);
  assert.equal(directory.directory[0].in_year,0);
  await api(next,input,409);
  await api(next,{...input,reuse:true,name:"Wrong"},409);
  await api(next,{...input,reuse:true,job_title:"B"},201);
  const current=await api(next);
  assert.equal(current.directory.length,1);
  assert.equal(current.directory[0].in_year,1);
  assert.equal(current.accounts.filter(a=>a.employee_id===id).length,1);
  const events=await api("/work-events");
  assert.equal(events.people.length,1);
  await api("/work-events",{revision:events.revision,action:"add",ids:[],name:"Trip",code:"CT",abroad:true,
    start:"2098-01-02",end:"2098-01-03",members:[{person:events.people[0].key}]});
  const old=(await api(first)).people[0];
  const profile={name:"Corrected",job_title:"B",email:"",notify_all_swaps:false,profile_revision:current.people[0].profile_revision};
  await api(next+"/"+id,{profile,generation:current.generation,staffing:null},200,"PATCH");
  const after=await api(first);
  assert.equal(after.people[0].name,profile.name);
  assert.equal(after.people[0].job_title,"A");
  assert.equal(after.people[0].profile_revision,old.profile_revision+1);
  assert.equal(after.accounts.find(a=>a.employee_id===id).name,profile.name);
  await api(first+"/"+id+"/profile",{...profile,name:"Stale",profile_revision:old.profile_revision},409,"PATCH");
  const report=await api("/work-events");
  assert.equal(report.people[0].name,profile.name);
  assert.equal(report.events[0].members[0].person,report.people[0].key);
  assert.equal(report.people[0].key,events.people[0].key);
  const path = next+"/"+id;
  for(const [role,effective_from] of [["INACTIVE","2099-04-01"],["OTHER","2099-07-01"]]){
    const view = await api(next+"?month="+effective_from.slice(0,7));
    await api(path, {
      generation:view.generation,profile:{...profile,profile_revision:view.people[0].profile_revision},
      staffing:{...staffing,role,effective_from}
    },200,"PATCH");
  }
  for(const [month,role] of [["03","OTHER"],["04","INACTIVE"],["07","OTHER"]]){
    const view=await api(next+"?month=2099-"+month);
    assert.equal(view.people[0].role,role);
    assert.equal(view.people[0].id,id);
  }
  const latest=await api(next);
  await api(path+"/profile",{...profile,name:"Renamed",profile_revision:latest.people[0].profile_revision},200,"PATCH");
  assert.equal((await api(first)).accounts.find(a=>a.employee_id===id).name,"Renamed");
  assert.equal((await api("/work-events")).events[0].members[0].person,events.people[0].key);
  assert.equal((await db.prepare("SELECT count(*) AS n FROM employees").first()).n,1);
});

test("New draft inherits December staff, not inactive or pending changes", async t => {
  const {db, client} = await isolatedSite(t,null,false);
  const api = await client("admin");
  const first = "/years/2095/personnel";
  const next = "/years/2096/personnel";
  await api("/years",{year:2095},201);
  for (const [i,role] of ["SHIFT","ADMIN","OTHER","INACTIVE","OTHER"].entries()) {
    await api(first,{
      ...person, employee_id:i+1, role, name:"Sample "+i, job_title:"Title "+i,
      email:"notify"+i+"@example.invalid",notify_all_swaps:true,
      admin_support:true,admin_holiday_support:true,can_night:false,
      effective_from:"2095-01-01",
      account:i===0?{access_email:"access@example.invalid",role:"employee",active:1}:undefined,
    },201);
  }
  await db.batch([
    db.prepare("INSERT INTO personnel_changes(year,employee_id,effective_from,payload_json,state,created_by) VALUES(2095,5,'2095-12-01',?,'applied','test')").bind(JSON.stringify({role:"INACTIVE"})),
    db.prepare("INSERT INTO personnel_changes(year,employee_id,effective_from,payload_json,state,created_by) VALUES(2095,1,'2095-12-01',?,'pending','test')").bind(JSON.stringify({role:"INACTIVE"})),
  ]);
  const before=await api(first+"?month=2095-12");
  await api("/years",{year:2096},201);
  await api("/years",{year:2096},409);
  const copied=await api(next);
  assert.deepEqual(copied.people.map(p=>[p.id,p.role]),[[1,"SHIFT"],[2,"ADMIN"],[3,"OTHER"]]);
  assert.equal(copied.pending.length,0);
  assert.deepEqual(copied.accounts,before.accounts);
  for(const p of copied.people) {
    const old=before.people.find(x=>x.id===p.id);
    for(const k of ["name","email","job_title","notify_all_swaps","leader","can_night","can_morning","can_afternoon","admin_support","admin_holiday_support"])
      assert.equal(p[k],old[k],k);
    assert.equal(p.profile_revision,0);
  }
  const {context}=await readYearContext(db,2096);
  assert.equal(context.days.length,366);
  for(const d of context.days) {
    assert.deepEqual(Object.keys(context.staff[d]),["1","2"]);
    assert.equal(context.staff[d][1].starts_on,"2096-01-01");
    assert.equal(context.staff[d][2].role,"ADMIN");
  }
  assert.equal(context.standard_work["2096-02"][1],null);
  assert.deepEqual(context.requests,[]);
  const p=copied.people[0];
  await api(next+"/1/profile",{name:p.name,email:"",job_title:"Changed",notify_all_swaps:false,profile_revision:0},200,"PATCH");
  assert.deepEqual(await api(first+"?month=2095-12"),before);
  await api("/years",{year:2097},201);
  assert.equal((await api("/years/2097/personnel")).people[0].job_title,"Changed");
  await api("/years",{year:2099},201);
  assert.equal((await api("/years/2099/personnel")).people.length,0);
});

test("Private portrait follows the permanent ID without changing planning or exposing bytes", async t => {
  const { db, client, origin, tokens } = await isolatedSite(t,null,false);
  const admin = await client("admin");
  const employee = await client("employee");
  for (const y of [2098,2099]) await createYearContext(db,y,makeDraftContext(y),actor);
  const path = "/years/2099/personnel", endpoint = path + "/1";
  const url = "/employees/1/photo";
  const image = () => fetch(origin + "/api" + url, {headers:{Cookie:"CF_Authorization=" + tokens.admin}});
  // Synthetic solid white 256px WebP.
  const photo = "UklGRqoAAABXRUJQVlA4IJ4AAADwEACdASoAAQABPm02mUmkIyKhICgAgA2JaW7hdrEbQAnsA99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk4UAA/v/RoAAAAAAAAAAAAA==";
  const input = {...person,role:"OTHER"};
  await admin(path,{...input,photo:"invalid"},400);
  await admin(path,{...input,photo},201);
  await employee(url,undefined,403);
  const res = await image();
  assert.equal(res.status,200);
  assert.equal(res.headers.get("content-type"),"image/webp");
  assert.match(res.headers.get("cache-control"),/no-store/);
  assert.equal(Buffer.from(await res.arrayBuffer()).toString("base64"),photo);
  const earlier = "/years/2098/personnel";
  await admin(earlier,{...input,reuse:true,effective_from:"2098-01-01"},201);
  assert.equal((await admin(earlier)).directory[0].has_photo,1);
  const data = await admin(path);
  assert.equal(data.directory[0].has_photo,1);
  assert.ok(!JSON.stringify(data).includes(photo));
  assert.equal((await employee(path)).directory,undefined);
  const { name,email,job_title,notify_all_swaps,profile_revision } = data.people[0];
  const payload = { generation:data.generation, staffing:null,profile:{name,email,job_title,notify_all_swaps,profile_revision} };
  const patch = (photo,status=200) => admin(endpoint,{...payload,photo},status,"PATCH");
  await employee(endpoint,{...payload,photo:null},403,"PATCH");
  await patch("A".repeat(136540),400);
  const wrong = Buffer.from(photo,"base64");
  wrong.writeUInt16LE(30,26);
  await patch(wrong.toString("base64"),400);
  await patch(undefined);
  assert.equal((await image()).status,200);
  await patch(null);
  assert.equal((await image()).status,404);
  assert.equal((await admin(earlier)).directory[0].has_photo,0);
  const frame = Buffer.from(photo,"base64");
  const wrapper = Buffer.from("565038580a00000020000000ff0000ff000049434350020000000000","hex");
  const chrome = Buffer.concat([frame.subarray(0,12), wrapper, frame.subarray(12)]);
  chrome.writeUInt32LE(chrome.length-8,4);
  await patch(chrome.toString("base64"));
  assert.deepEqual(Buffer.from(await (await image()).arrayBuffer()),frame);
  const after = await admin(path);
  assert.equal(after.generation,data.generation);
  assert.equal(after.people[0].profile_revision,profile_revision);
  assert.deepEqual(after.pending,data.pending);
  const logs = (await db.prepare("SELECT action,detail FROM events WHERE action LIKE '%ảnh nhân sự'").all()).results;
  assert.equal(logs.length,3);
  assert.ok(logs.every(e=>e.detail==="#1"));
  await admin(endpoint,{...payload,photo:null,profile:{...payload.profile,profile_revision:profile_revision+1}},409,"PATCH");
  assert.equal((await image()).status,200);
});
