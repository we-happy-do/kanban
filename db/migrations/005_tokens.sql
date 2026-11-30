-- Up Migration
CREATE TABLE project_tokens (
  id uuid PRIMARY KEY,
  project_id uuid NOT NULL REFERENCES projects(id),
  name text NOT NULL CHECK (length(btrim(name)) > 0),
  digest text NOT NULL UNIQUE,
  issued_by uuid NOT NULL REFERENCES accounts(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL CHECK (expires_at > created_at),
  revoked_at timestamptz
);
CREATE INDEX project_tokens_project ON project_tokens(project_id,created_at DESC,id);

-- Down Migration
DROP TABLE project_tokens;
