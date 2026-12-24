ALTER TABLE operation_months ADD COLUMN is_visible INTEGER NOT NULL DEFAULT 1
  CHECK(is_visible IN (0,1));

-- Previously a missing month meant closed. Preserve that for existing years.
INSERT OR IGNORE INTO operation_months(month,is_open)
SELECT printf('%04d-%02d',year,m.value),0
FROM years CROSS JOIN json_each('[1,2,3,4,5,6,7,8,9,10,11,12]') m;
