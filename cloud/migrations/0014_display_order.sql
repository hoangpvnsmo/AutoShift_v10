-- Presentation only. IDs, solver inputs and schedule versions stay unchanged.
ALTER TABLE employee_profiles ADD COLUMN display_order INTEGER CHECK(display_order > 0);
UPDATE employee_profiles SET display_order=employee_id;

CREATE TRIGGER append_profile AFTER INSERT ON employee_profiles
WHEN NEW.display_order IS NULL
BEGIN
 UPDATE employee_profiles SET display_order=(
   SELECT coalesce(max(display_order),0)+1 FROM employee_profiles WHERE year=NEW.year
 ) WHERE year=NEW.year AND employee_id=NEW.employee_id;
END;
