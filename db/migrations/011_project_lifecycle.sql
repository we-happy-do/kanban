-- Up Migration
ALTER TABLE projects
  ADD COLUMN description text NOT NULL DEFAULT '' CHECK (length(description) <= 500),
  ADD COLUMN color text CHECK (color IS NULL OR color IN ('slate','blue','indigo','violet','emerald','amber','orange','rose')),
  ADD COLUMN archived_at timestamptz(3);

CREATE TABLE project_favorites (
  user_id uuid NOT NULL REFERENCES accounts(id),
  project_id uuid NOT NULL REFERENCES projects(id),
  created_at timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (user_id, project_id)
);
CREATE INDEX project_favorites_by_project ON project_favorites(project_id);

-- Down Migration
DROP TABLE project_favorites;
ALTER TABLE projects
  DROP COLUMN archived_at,
  DROP COLUMN color,
  DROP COLUMN description;
