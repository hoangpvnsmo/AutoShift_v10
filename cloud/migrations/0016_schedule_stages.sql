-- Immutable month content stays in month_versions. A stage records its use.
CREATE TABLE schedule_stages (
  id INTEGER PRIMARY KEY,
  month TEXT NOT NULL,
  stage TEXT NOT NULL CHECK(stage IN ('REGISTRATION','REPAIR','PUBLISH_1','PUBLISH_2')),
  version_id INTEGER NOT NULL REFERENCES month_versions(id),
  source_id INTEGER REFERENCES schedule_stages(id),
  job_id INTEGER REFERENCES jobs(id),
  metadata_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(metadata_json)),
  created_at TEXT,
  created_by INTEGER REFERENCES users(id),
  recalled_at TEXT,
  UNIQUE(job_id,stage)
);
CREATE INDEX stages_month ON schedule_stages(month,stage,id);
CREATE UNIQUE INDEX one_first_per_month ON schedule_stages(month)
  WHERE stage='PUBLISH_1' AND recalled_at IS NULL;
CREATE UNIQUE INDEX one_final_per_month ON schedule_stages(month)
  WHERE stage='PUBLISH_2' AND recalled_at IS NULL;
ALTER TABLE operation_months ADD COLUMN active_stage_id INTEGER REFERENCES schedule_stages(id);
ALTER TABLE operation_events ADD COLUMN stage_id INTEGER REFERENCES schedule_stages(id);

-- Historical results have no guaranteed copy of the original registration list.
INSERT INTO schedule_stages(month,stage,version_id,job_id,metadata_json,created_at,created_by)
SELECT j.month,'REPAIR',v.id,j.id,'{"legacy":true}',j.finished_at,u.id
FROM jobs j JOIN month_versions v ON v.month=j.month AND v.id=j.result_id
LEFT JOIN users u ON u.username=j.actor
WHERE j.workflow IN ('repair','tet_repair') AND j.status='succeeded';

-- Only map a known official baseline. Do not treat live edits as approved.
INSERT INTO schedule_stages(month,stage,version_id,metadata_json,created_at,created_by)
SELECT o.month,'PUBLISH_2',v.id,'{"legacy":true}',e.stamp,u.id
FROM operation_months o JOIN month_versions v ON v.month=o.month AND v.id=coalesce(o.baseline,o.current)
LEFT JOIN operation_events e ON e.id=(
  SELECT max(id) FROM operation_events WHERE month=o.month AND channel='official'
    AND epoch=o.epoch AND action='Công bố chính thức' AND after_id=v.id)
LEFT JOIN users u ON u.username=e.actor
WHERE o.current IS NOT NULL;

UPDATE operation_months SET active_stage_id=CASE WHEN current IS NOT NULL THEN
  (SELECT id FROM schedule_stages WHERE month=operation_months.month AND stage='PUBLISH_2')
  ELSE (SELECT id FROM schedule_stages WHERE job_id=operation_months.source_job
    AND month=operation_months.month AND stage='REPAIR') END;
