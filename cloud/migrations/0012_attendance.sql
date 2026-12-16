CREATE TABLE attendance (
 month TEXT PRIMARY KEY,
 revision INTEGER NOT NULL,
 data_json TEXT NOT NULL,
 updated_at TEXT NOT NULL,
 updated_by TEXT NOT NULL
);
