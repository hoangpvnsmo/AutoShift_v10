-- One optional WebP portrait per permanent employee, shared across years.
ALTER TABLE employees ADD COLUMN photo BLOB
  CHECK (photo IS NULL OR (typeof(photo) = 'blob' AND length(photo) BETWEEN 32 AND 102400));
