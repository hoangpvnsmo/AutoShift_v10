-- Preserve non-shift calendars across replacement of solver versions.
ALTER TABLE operation_months ADD COLUMN other_proposed TEXT NOT NULL DEFAULT '{}';
ALTER TABLE operation_months ADD COLUMN other_official TEXT NOT NULL DEFAULT '{}';
CREATE INDEX IF NOT EXISTS personnel_effective ON personnel_changes(year,employee_id,state,effective_from);
