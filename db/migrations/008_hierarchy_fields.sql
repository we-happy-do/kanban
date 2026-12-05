-- Up Migration
ALTER TABLE work_items
  ADD COLUMN parent_id uuid,
  ADD CONSTRAINT work_items_parent_fkey FOREIGN KEY (project_id, parent_id) REFERENCES work_items(project_id, id),
  ADD CONSTRAINT work_items_parent_not_self CHECK (parent_id IS NULL OR parent_id <> id);

CREATE INDEX work_items_parent_idx ON work_items(project_id, parent_id) WHERE parent_id IS NOT NULL;

CREATE TABLE custom_fields (
  id uuid PRIMARY KEY,
  project_id uuid NOT NULL REFERENCES projects(id),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 60),
  field_type text NOT NULL CHECK (field_type IN ('single_select', 'multi_select', 'number')),
  options jsonb NOT NULL DEFAULT '[]'::jsonb,
  position integer NOT NULL CHECK (position > 0),
  show_in_table boolean NOT NULL DEFAULT false,
  show_in_board boolean NOT NULL DEFAULT false,
  enabled boolean NOT NULL DEFAULT true,
  UNIQUE (project_id, id)
);

CREATE INDEX custom_fields_order ON custom_fields(project_id, position, id);

CREATE TABLE work_item_field_values (
  project_id uuid NOT NULL,
  item_id uuid NOT NULL,
  field_id uuid NOT NULL,
  value_json jsonb NOT NULL,
  PRIMARY KEY (item_id, field_id),
  FOREIGN KEY (project_id, item_id) REFERENCES work_items(project_id, id),
  FOREIGN KEY (project_id, field_id) REFERENCES custom_fields(project_id, id)
);

CREATE INDEX work_item_field_values_by_field ON work_item_field_values(project_id, field_id);

-- Down Migration
DROP TABLE work_item_field_values, custom_fields;
DROP INDEX work_items_parent_idx;
ALTER TABLE work_items
  DROP CONSTRAINT work_items_parent_not_self,
  DROP CONSTRAINT work_items_parent_fkey,
  DROP COLUMN parent_id;
