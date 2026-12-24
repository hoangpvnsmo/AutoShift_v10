import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";

const sql = name => readFileSync("migrations/" + name, "utf8");
const migration = sql("0013_employees.sql");

function previous(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  for (const file of readdirSync("migrations").sort())
    if (file.endsWith(".sql") && file < "0013") db.exec(sql(file));
  db.exec(`
    INSERT INTO years(year,context_json) VALUES
      (2098,'{"employees":{"7":"Original","8":"Context"}}'),(2099,'{}');
    INSERT INTO employee_profiles(year,employee_id,name)
      VALUES(2098,7,'Sample'),(2099,7,'Sample');
    INSERT INTO work_events(id,action_id,name,code,source) VALUES(1,'t','Training','DT','manual');
    INSERT INTO work_event_members VALUES(1,'7:sample','2098-01-01','2098-01-02','manual','');
  `);
  return db;
}

test("employee migration preserves historical IDs, context-only names and CT/DT links", t => {
  const db = previous(t);
  db.exec(migration);
  assert.deepEqual(db.prepare("SELECT employee_id,name FROM employees ORDER BY employee_id").all()
    .map(p=>[p.employee_id,p.name]), [[7,"Sample"],[8,"Context"]]);
  assert.equal(db.prepare("SELECT person_key FROM work_event_members").get().person_key,"7");
  assert.throws(()=>db.exec("DELETE FROM employees WHERE employee_id=7"),/permanent_employee_id/);
  assert.throws(()=>db.exec("UPDATE employees SET employee_id=12 WHERE employee_id=7"),/permanent_employee_id/);
  assert.throws(()=>db.exec("INSERT INTO employee_profiles(year,employee_id,name) VALUES(2099,8,'Different')"),/stale_personnel_edit/);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM employee_profiles").get().n,2);
});

test("employee migration rolls back when one number represents different names", t => {
  const db = previous(t);
  db.exec("UPDATE employee_profiles SET name='Different' WHERE year=2099");
  assert.throws(()=>db.exec("BEGIN;"+migration+"COMMIT;"),/UNIQUE constraint failed/);
  db.exec("ROLLBACK");
  assert.equal(db.prepare("SELECT person_key FROM work_event_members").get().person_key,"7:sample");
  assert.equal(db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE name='employees'").get().n,0);
});

test("Migration 0019 preserves registrations, flags, constraints and monthly index", t => {
  const db = new DatabaseSync(":memory:");
  t.after(()=>db.close());
  for (const file of readdirSync("migrations").sort())
    if (file.endsWith(".sql") && file < "0019") db.exec(sql(file));
  const insert = () => db.prepare("INSERT INTO registrations VALUES('2099-01','2099-01-01',?,?,'test','old','stamp',?)");
  ["CT","DT","BKD","OFF",null].forEach((code,i)=>insert().run(i+1,code,i<2?i:null));
  const all = () => db.prepare("SELECT * FROM registrations ORDER BY employee_id").all();
  const before=all();
  db.exec(sql("0019_registration_t.sql"));
  assert.deepEqual(all(),before);
  insert().run(6,"T",null);
  assert.throws(()=>insert().run(6,"CT",null),/UNIQUE/);
  assert.throws(()=>insert().run(7,"X",null),/CHECK/);
  assert.ok(db.prepare("PRAGMA index_list(registrations)").all().some(i=>i.name==="registrations_month"));
});

test("Migration 0020 preserves existing registration windows including implicit closures", t => {
  const db = new DatabaseSync(":memory:");
  t.after(()=>db.close());
  for (const file of readdirSync("migrations").sort())
    if (file.endsWith(".sql") && file < "0020") db.exec(sql(file));
  db.exec(`INSERT INTO years(year,context_json) VALUES(2099,'{}');
    INSERT INTO operation_months(month,is_open,deadline) VALUES
    ('2099-01',0,NULL),('2099-02',1,'2099-01-30');`);
  db.exec(sql("0020_registration_visibility.sql"));
  assert.equal(db.prepare("SELECT count(*) n FROM operation_months WHERE is_visible=1 AND is_open=0").get().n,11);
  assert.equal(db.prepare("SELECT deadline FROM operation_months WHERE is_visible=1 AND is_open=1").get().deadline,"2099-01-30");
});
