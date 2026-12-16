-- Up Migration
ALTER TABLE project_tokens
  ADD COLUMN scope text NOT NULL DEFAULT 'read_only'
  CHECK (scope IN ('read_only', 'read_write'));

-- Down Migration
ALTER TABLE project_tokens
  DROP COLUMN scope;
