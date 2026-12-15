-- Migration number: 0003 	 2026-12-15T07:18:28.316Z
CREATE TABLE IF NOT EXISTS employee_profiles (
 year INTEGER NOT NULL REFERENCES years(year) ON DELETE CASCADE,
 employee_id INTEGER NOT NULL, name TEXT NOT NULL, email TEXT NOT NULL DEFAULT '',
 job_title TEXT NOT NULL DEFAULT '', notify_all_swaps INTEGER NOT NULL DEFAULT 0,
 standalone INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY(year, employee_id)
);
CREATE TABLE IF NOT EXISTS personnel_changes (
 id INTEGER PRIMARY KEY, year INTEGER NOT NULL, effective_from TEXT NOT NULL,
 employee_id INTEGER NOT NULL, payload_json TEXT NOT NULL,
 state TEXT NOT NULL DEFAULT 'pending', created_by TEXT NOT NULL
);