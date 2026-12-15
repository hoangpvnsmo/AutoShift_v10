-- Migration number: 0004 	 2026-12-15T07:26:02.697Z
-- Daily scheduling context

CREATE TABLE year_context_days (
    year INTEGER NOT NULL
        REFERENCES years(year) ON DELETE CASCADE,

    day TEXT NOT NULL,

    staff_json TEXT NOT NULL,

    demands_json TEXT NOT NULL,

    PRIMARY KEY (year, day)
);