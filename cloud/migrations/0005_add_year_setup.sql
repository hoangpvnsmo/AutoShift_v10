-- Migration number: 0005 	 2026-12-15T07:48:18.334Z
ALTER TABLE years
ADD COLUMN input_status TEXT NOT NULL DEFAULT 'draft'
CHECK (input_status IN ('draft', 'ready'));

CREATE TABLE events (
    id INTEGER PRIMARY KEY,
    created_at TEXT NOT NULL,
    actor TEXT NOT NULL,
    actor_user_id INTEGER,
    action TEXT NOT NULL,
    month TEXT,
    detail TEXT NOT NULL
);