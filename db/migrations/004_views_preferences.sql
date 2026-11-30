-- Up Migration
CREATE TABLE saved_views (
  id uuid PRIMARY KEY,
  project_id uuid NOT NULL REFERENCES projects(id),
  owner_id uuid REFERENCES accounts(id),
  name text NOT NULL CHECK (length(btrim(name)) > 0),
  config jsonb NOT NULL,
  UNIQUE NULLS NOT DISTINCT (project_id, owner_id, name)
);
CREATE INDEX saved_views_visibility ON saved_views(project_id, owner_id);
CREATE TABLE range_preferences (
  project_id uuid NOT NULL REFERENCES projects(id),
  user_id uuid NOT NULL REFERENCES accounts(id),
  iteration_id uuid,
  PRIMARY KEY (project_id,user_id),
  FOREIGN KEY (project_id,iteration_id) REFERENCES iterations(project_id,id)
);

-- Down Migration
DROP TABLE range_preferences, saved_views;
