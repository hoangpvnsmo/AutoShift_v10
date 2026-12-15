-- Migration number: 0006 	 2026-12-15T08:15:28.435Z
ALTER TABLE employee_profiles
ADD COLUMN profile_revision INTEGER NOT NULL DEFAULT 0;