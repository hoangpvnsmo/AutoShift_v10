-- SQLite cannot alter a CHECK in place. Copy all existing rows and restore the index.
CREATE TABLE registrations_t (
 month TEXT NOT NULL, day TEXT NOT NULL, employee_id INTEGER NOT NULL,
 code TEXT CHECK(code IN ('BKD','CT','DT','OFF','T') OR code IS NULL),
 updated_by TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL DEFAULT '',
 abroad INTEGER CHECK(abroad IN (0,1) OR abroad IS NULL),
 PRIMARY KEY(day,employee_id)
);
INSERT INTO registrations_t(month,day,employee_id,code,updated_by,note,updated_at,abroad)
 SELECT month,day,employee_id,code,updated_by,note,updated_at,abroad FROM registrations;
DROP TABLE registrations;
ALTER TABLE registrations_t RENAME TO registrations;
CREATE INDEX registrations_month ON registrations(month);
