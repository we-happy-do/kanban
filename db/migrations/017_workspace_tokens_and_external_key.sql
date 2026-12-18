-- Up Migration
CREATE TABLE workspace_tokens (
  id uuid PRIMARY KEY,
  name text NOT NULL CHECK (length(btrim(name)) > 0),
  digest text NOT NULL UNIQUE,
  issued_by uuid NOT NULL REFERENCES accounts(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL CHECK (expires_at > created_at),
  revoked_at timestamptz,
  allow_comments boolean NOT NULL DEFAULT false,
  scope text NOT NULL DEFAULT 'read_only' CHECK (scope IN ('read_only', 'read_write'))
);
CREATE INDEX workspace_tokens_created ON workspace_tokens(created_at DESC, id);

ALTER TABLE work_items
  ADD COLUMN external_key text CHECK (
    external_key IS NULL OR (length(btrim(external_key)) BETWEEN 1 AND 128 AND external_key = btrim(external_key))
  ),
  ADD COLUMN external_url text CHECK (
    external_url IS NULL OR (
      length(btrim(external_url)) BETWEEN 1 AND 1000
      AND external_url = btrim(external_url)
      AND external_url ~* '^https?://'
    )
  );

CREATE UNIQUE INDEX work_items_project_external_key_uidx
  ON work_items(project_id, external_key)
  WHERE external_key IS NOT NULL;

-- Down Migration
DROP INDEX work_items_project_external_key_uidx;
ALTER TABLE work_items
  DROP COLUMN external_url,
  DROP COLUMN external_key;
DROP TABLE workspace_tokens;
