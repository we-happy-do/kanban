-- Up Migration
CREATE TABLE iterations (
  id uuid PRIMARY KEY,
  project_id uuid NOT NULL REFERENCES projects(id),
  name text NOT NULL CHECK (length(btrim(name)) > 0),
  starts_on date NOT NULL,
  ends_on date NOT NULL CHECK (ends_on >= starts_on),
  archived_at timestamptz(3),
  UNIQUE (project_id, id)
);
CREATE INDEX iterations_project ON iterations(project_id, starts_on, id);

CREATE TABLE statuses (
  id uuid PRIMARY KEY,
  project_id uuid NOT NULL REFERENCES projects(id),
  name text NOT NULL CHECK (length(btrim(name)) > 0),
  category text NOT NULL CHECK (category IN ('unstarted','started','completed')),
  position integer NOT NULL CHECK (position > 0),
  enabled boolean NOT NULL DEFAULT true,
  is_default boolean NOT NULL DEFAULT false CHECK (NOT is_default OR (enabled AND category = 'unstarted')),
  UNIQUE (project_id, id)
);
CREATE UNIQUE INDEX status_default ON statuses(project_id) WHERE is_default;
CREATE INDEX status_order ON statuses(project_id, position, id);
CREATE TABLE project_counters (
  project_id uuid PRIMARY KEY REFERENCES projects(id),
  last_number integer NOT NULL DEFAULT 0 CHECK (last_number >= 0)
);
INSERT INTO project_counters(project_id) SELECT id FROM projects;
INSERT INTO statuses(id,project_id,name,category,position,is_default)
SELECT gen_random_uuid(), p.id, s.name, s.category, s.position, s.is_default FROM projects p
CROSS JOIN (VALUES ('未开始','unstarted',1,true),('进行中','started',2,false),('已完成','completed',3,false)) AS s(name,category,position,is_default);

CREATE TABLE work_items (
  id uuid PRIMARY KEY,
  project_id uuid NOT NULL REFERENCES projects(id),
  number integer NOT NULL CHECK (number > 0),
  title text NOT NULL CHECK (length(btrim(title)) > 0),
  description text NOT NULL DEFAULT '',
  type text NOT NULL CHECK (type IN ('task','requirement','defect')),
  status_id uuid NOT NULL,
  assignee_id uuid,
  priority text NOT NULL CHECK (priority IN ('low','normal','high','urgent')),
  due_date date,
  iteration_id uuid,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  archived_at timestamptz(3),
  created_at timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (project_id,id),
  UNIQUE (project_id,number),
  FOREIGN KEY (project_id,status_id) REFERENCES statuses(project_id,id),
  FOREIGN KEY (project_id,iteration_id) REFERENCES iterations(project_id,id),
  FOREIGN KEY (project_id,assignee_id) REFERENCES project_members(project_id,user_id)
);
CREATE INDEX work_items_by_scope ON work_items(project_id,iteration_id,number);
CREATE INDEX work_items_active_status ON work_items(project_id,status_id) WHERE archived_at IS NULL;

CREATE TABLE work_item_events (
  id uuid PRIMARY KEY,
  project_id uuid NOT NULL,
  item_id uuid NOT NULL,
  actor_id uuid NOT NULL REFERENCES accounts(id),
  change_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('created','status','assignee','type','moved','archived','restored')),
  occurred_at timestamptz(3) NOT NULL,
  before_snapshot jsonb,
  after_snapshot jsonb NOT NULL,
  FOREIGN KEY (project_id,item_id) REFERENCES work_items(project_id,id),
  CHECK ((kind = 'created') = (before_snapshot IS NULL))
);
CREATE INDEX work_item_events_by_project_time ON work_item_events(project_id,occurred_at DESC,id DESC);
CREATE INDEX work_item_events_by_item ON work_item_events(project_id,item_id,occurred_at DESC,id DESC);

-- Down Migration
DROP TABLE work_item_events, work_items, project_counters, statuses, iterations;
