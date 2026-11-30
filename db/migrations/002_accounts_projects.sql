-- Up Migration
CREATE TABLE workspace (id boolean PRIMARY KEY DEFAULT true CHECK (id));
INSERT INTO workspace DEFAULT VALUES;

CREATE TABLE accounts (
  id uuid PRIMARY KEY,
  login text NOT NULL UNIQUE CHECK (login = lower(login)),
  display_name text NOT NULL CHECK (length(btrim(display_name)) > 0),
  email text,
  password_hash text,
  temp_digest text,
  temp_expires timestamptz,
  disabled_at timestamptz,
  workspace_admin boolean NOT NULL DEFAULT false,
  failed_logins int NOT NULL DEFAULT 0,
  first_failure_at timestamptz,
  CHECK ((temp_digest IS NULL) = (temp_expires IS NULL))
);

CREATE TABLE user_sessions (
  digest text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES accounts(id),
  expires_at timestamptz NOT NULL,
  must_change_password boolean NOT NULL
);
CREATE INDEX user_sessions_account ON user_sessions(user_id);

CREATE TABLE projects (
  id uuid PRIMARY KEY,
  code text NOT NULL UNIQUE CHECK (code ~ '^[A-Z0-9]{1,12}$'),
  name text NOT NULL CHECK (length(btrim(name)) > 0)
);

CREATE TABLE project_members (
  project_id uuid NOT NULL REFERENCES projects(id),
  user_id uuid NOT NULL REFERENCES accounts(id),
  role text NOT NULL CHECK (role IN ('admin','member')),
  exited_at timestamptz,
  PRIMARY KEY (project_id, user_id)
);
CREATE INDEX project_members_account ON project_members(user_id, project_id) WHERE exited_at IS NULL;

-- Down Migration
DROP TABLE project_members, projects, user_sessions, accounts, workspace;
