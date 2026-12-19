-- Give in-flight jobs a full grace period when upgrading.
ALTER TABLE jobs ADD COLUMN heartbeat_at INTEGER;
CREATE INDEX jobs_status ON jobs(status, id);
CREATE INDEX registrations_month ON registrations(month);
UPDATE jobs SET heartbeat_at=unixepoch() WHERE status='running';
