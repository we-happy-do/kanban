-- Up Migration
CREATE TABLE work_item_links (
  id uuid PRIMARY KEY,
  project_id uuid NOT NULL,
  source_id uuid NOT NULL,
  target_id uuid NOT NULL,
  link_type text NOT NULL CHECK (link_type IN ('blocks', 'relates_to')),
  created_by uuid NOT NULL REFERENCES accounts(id),
  created_at timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (project_id, source_id) REFERENCES work_items(project_id, id),
  FOREIGN KEY (project_id, target_id) REFERENCES work_items(project_id, id),
  CHECK (source_id <> target_id),
  CHECK (link_type = 'blocks' OR source_id < target_id)
);

CREATE UNIQUE INDEX work_item_links_unique_edge
  ON work_item_links (project_id, source_id, target_id, link_type);

CREATE UNIQUE INDEX work_item_links_blocks_pair_unique
  ON work_item_links (project_id, LEAST(source_id, target_id), GREATEST(source_id, target_id))
  WHERE link_type = 'blocks';

CREATE INDEX work_item_links_by_source
  ON work_item_links (project_id, source_id, link_type);

CREATE INDEX work_item_links_by_target
  ON work_item_links (project_id, target_id, link_type);

-- Down Migration
DROP TABLE work_item_links;
