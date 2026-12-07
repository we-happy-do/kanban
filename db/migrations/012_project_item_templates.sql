-- Up Migration
CREATE TABLE project_item_templates (
  project_id uuid NOT NULL REFERENCES projects(id),
  item_type text NOT NULL CHECK (item_type IN ('task', 'requirement', 'defect')),
  template_markdown text NOT NULL DEFAULT '' CHECK (length(template_markdown) <= 10000),
  updated_at timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (project_id, item_type)
);

-- Down Migration
DROP TABLE project_item_templates;
