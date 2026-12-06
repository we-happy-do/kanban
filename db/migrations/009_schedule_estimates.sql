-- Up Migration
ALTER TABLE work_items
  ADD COLUMN start_date date,
  ADD COLUMN estimate_days numeric(6,2),
  ADD CONSTRAINT work_items_estimate_days_range
    CHECK (estimate_days IS NULL OR (estimate_days >= 0 AND estimate_days <= 999)),
  ADD CONSTRAINT work_items_date_order
    CHECK (start_date IS NULL OR due_date IS NULL OR due_date >= start_date);

CREATE INDEX work_items_schedule_idx
  ON work_items (project_id, assignee_id, start_date, due_date)
  WHERE archived_at IS NULL;

-- Down Migration
DROP INDEX work_items_schedule_idx;
ALTER TABLE work_items
  DROP CONSTRAINT work_items_date_order,
  DROP CONSTRAINT work_items_estimate_days_range,
  DROP COLUMN estimate_days,
  DROP COLUMN start_date;
