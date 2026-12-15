-- Migration number: 0001 	 2026-12-15T06:17:59.475Z

-- AutoShift V8 Hybrid Cloud
-- Migration 0001: User accounts

CREATE TABLE users (
    id INTEGER PRIMARY KEY,

    username TEXT NOT NULL UNIQUE COLLATE NOCASE,

    name TEXT NOT NULL,

    access_email TEXT NOT NULL UNIQUE COLLATE NOCASE,

    role TEXT NOT NULL
        CHECK (role IN ('admin', 'employee', 'viewer')),

    employee_id INTEGER,

    active INTEGER NOT NULL DEFAULT 1
        CHECK (active IN (0, 1))
);
