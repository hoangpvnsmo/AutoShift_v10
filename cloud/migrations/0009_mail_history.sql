-- Archive completed V8 notifications. No mail sender is enabled.
CREATE TABLE IF NOT EXISTS mail_outbox (
 event_id INTEGER PRIMARY KEY REFERENCES operation_events(id) ON DELETE CASCADE,
 recipients TEXT NOT NULL, remaining TEXT NOT NULL, names TEXT NOT NULL,
 status TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
 next_attempt_at INTEGER NOT NULL DEFAULT 0, sent_at TEXT, last_error TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS mail_due ON mail_outbox(status,next_attempt_at);
