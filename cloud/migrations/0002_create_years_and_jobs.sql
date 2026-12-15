-- Migration number: 0002 	 2026-12-15T06:40:13.426Z
CREATE TABLE IF NOT EXISTS years (
 year INTEGER PRIMARY KEY, context_json TEXT NOT NULL,
 base_revision_id INTEGER, current_revision_id INTEGER,
 generation INTEGER NOT NULL DEFAULT 0, demo INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS jobs (
 id INTEGER PRIMARY KEY, workflow TEXT NOT NULL, year INTEGER NOT NULL, month TEXT,
 status TEXT NOT NULL, actor TEXT NOT NULL, created_at TEXT NOT NULL,
 finished_at TEXT, log TEXT NOT NULL DEFAULT '', request_json TEXT NOT NULL,
 source_generation INTEGER NOT NULL, request_generation INTEGER NOT NULL DEFAULT 0,
 source_months_json TEXT NOT NULL DEFAULT '{}',
 result_id INTEGER, result_context_patch TEXT NOT NULL DEFAULT '{}',
 report_json TEXT NOT NULL DEFAULT '{}', applied INTEGER NOT NULL DEFAULT 0, pid INTEGER
);