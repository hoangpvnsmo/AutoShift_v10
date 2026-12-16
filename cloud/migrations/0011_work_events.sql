-- NULL preserves the meaning of legacy registrations.
ALTER TABLE registrations ADD COLUMN abroad INTEGER CHECK(abroad IN (0,1) OR abroad IS NULL);

-- Append-only decisions. Undo invalidates one action, never a schedule.
CREATE TABLE work_events (
 id INTEGER PRIMARY KEY,
 action_id TEXT NOT NULL, start_day TEXT, end_day TEXT,
 name TEXT NOT NULL, code TEXT NOT NULL CHECK(code IN ('CT','DT')),
 abroad INTEGER CHECK(abroad IN (0,1) OR abroad IS NULL),
 source TEXT NOT NULL CHECK(source IN ('manual','official','mixed')),
 supersedes TEXT NOT NULL DEFAULT '[]',
 removed INTEGER NOT NULL DEFAULT 0, undone INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE work_event_members (
 event_id INTEGER NOT NULL REFERENCES work_events(id) ON DELETE CASCADE,
 person_key TEXT NOT NULL, start_day TEXT NOT NULL, end_day TEXT NOT NULL,
 origin TEXT NOT NULL, signature TEXT NOT NULL,
 PRIMARY KEY(event_id,person_key,start_day,origin)
);
