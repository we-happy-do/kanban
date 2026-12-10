-- Up Migration
ALTER TABLE projects
  ADD COLUMN required_builtin_fields text[] NOT NULL DEFAULT '{}'::text[]
  CHECK (required_builtin_fields <@ ARRAY['assignee','startDate','dueDate','estimateDays','description']::text[]);

ALTER TABLE custom_fields
  ADD COLUMN required boolean NOT NULL DEFAULT false;

-- Down Migration
ALTER TABLE custom_fields
  DROP COLUMN required;

ALTER TABLE projects
  DROP COLUMN required_builtin_fields;
