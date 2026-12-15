-- Migration number: 0007 	 2026-12-15T08:46:52.765Z
CREATE TABLE write_guard (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    ok INTEGER NOT NULL
        CONSTRAINT stale_personnel_edit CHECK (ok = 1)
);