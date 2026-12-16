-- One permanent ID, independent of the lifetime of any individual planning year.
CREATE TABLE employees (
 employee_id INTEGER PRIMARY KEY AUTOINCREMENT CHECK(employee_id>0),
 employee_code TEXT UNIQUE,
 name TEXT NOT NULL CHECK(length(trim(name))>0)
);

-- Conflicting names for one ID deliberately abort the migration. A year's
-- corrected profile takes precedence over its original solver snapshot.
INSERT INTO employees(employee_id,name)
SELECT employee_id,name FROM employee_profiles
UNION
SELECT CAST(j.key AS INTEGER),j.value FROM years y,json_each(y.context_json,'$.employees') j
WHERE NOT EXISTS (SELECT 1 FROM employee_profiles p
 WHERE p.year=y.year AND p.employee_id=CAST(j.key AS INTEGER));

INSERT INTO write_guard(id,ok) SELECT 1,0 WHERE EXISTS(
 SELECT 1 FROM users u LEFT JOIN employees e USING(employee_id)
 WHERE u.employee_id IS NOT NULL AND (e.employee_id IS NULL OR u.name<>e.name)
);
CREATE UNIQUE INDEX one_account_per_employee ON users(employee_id) WHERE employee_id IS NOT NULL;

CREATE INDEX employee_profile_identity ON employee_profiles(employee_id,year);

-- Existing member keys were "id:normalized name". Keep the same event history.
INSERT INTO write_guard(id,ok) SELECT 1,0 WHERE EXISTS(
 SELECT 1 FROM work_event_members m WHERE NOT EXISTS(
 SELECT 1 FROM employees e WHERE instr(m.person_key,CAST(e.employee_id AS TEXT)||':')=1)
);
-- Reject ambiguous historical links instead of silently joining two names.
INSERT INTO write_guard(id,ok) SELECT 1,0 WHERE EXISTS(
 SELECT 1 FROM work_event_members
 GROUP BY substr(person_key,1,instr(person_key,':')-1)
 HAVING count(DISTINCT person_key)>1
);
UPDATE work_event_members SET person_key=substr(person_key,1,instr(person_key,':')-1);

CREATE TRIGGER employees_no_delete BEFORE DELETE ON employees
BEGIN
 SELECT RAISE(ABORT,'permanent_employee_id');
END;
CREATE TRIGGER employees_no_rekey BEFORE UPDATE OF employee_id ON employees
WHEN NEW.employee_id<>OLD.employee_id
BEGIN
 SELECT RAISE(ABORT,'permanent_employee_id');
END;

-- Cover all entry paths including V8 import, snapshot and Replan. AFTER INSERT
-- avoids touching a profile skipped by Replan's INSERT OR IGNORE.
CREATE TRIGGER profile_identity AFTER INSERT ON employee_profiles
BEGIN
 INSERT INTO employees(employee_id,name)
 SELECT NEW.employee_id,NEW.name WHERE NOT EXISTS(
 SELECT 1 FROM employees WHERE employee_id=NEW.employee_id);
 SELECT RAISE(ABORT,'stale_personnel_edit') WHERE NOT EXISTS(
 SELECT 1 FROM employees WHERE employee_id=NEW.employee_id AND name=NEW.name);
END;
CREATE TRIGGER profile_no_rekey BEFORE UPDATE OF employee_id ON employee_profiles
WHEN NEW.employee_id<>OLD.employee_id
BEGIN
 SELECT RAISE(ABORT,'permanent_employee_id');
END;
CREATE TRIGGER profile_rename AFTER UPDATE OF name ON employee_profiles
WHEN NEW.name<>OLD.name
BEGIN
 UPDATE employees SET name=NEW.name WHERE employee_id=NEW.employee_id AND name<>NEW.name;
END;
CREATE TRIGGER employee_rename AFTER UPDATE OF name ON employees
WHEN NEW.name<>OLD.name
BEGIN
 UPDATE employee_profiles SET name=NEW.name,profile_revision=profile_revision+1
 WHERE employee_id=NEW.employee_id AND name<>NEW.name;
 UPDATE personnel_changes SET payload_json=json_set(payload_json,'$.name',NEW.name)
 WHERE employee_id=NEW.employee_id AND state='pending' AND json_type(payload_json,'$.name') IS NOT NULL;
END;

CREATE TRIGGER account_identity BEFORE INSERT ON users
WHEN NEW.employee_id IS NOT NULL AND NOT EXISTS (
 SELECT 1 FROM employees WHERE employee_id=NEW.employee_id)
BEGIN
 SELECT RAISE(ABORT,'stale_personnel_edit');
END;
CREATE TRIGGER account_no_rekey BEFORE UPDATE OF employee_id ON users
WHEN NEW.employee_id IS NOT OLD.employee_id
BEGIN
 SELECT RAISE(ABORT,'permanent_employee_id');
END;
