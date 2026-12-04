-- Up Migration
CREATE TABLE work_item_comments (
  id uuid PRIMARY KEY,
  project_id uuid NOT NULL,
  item_id uuid NOT NULL,
  author_id uuid NOT NULL REFERENCES accounts(id),
  body text NOT NULL CHECK (length(btrim(body)) > 0 AND length(body) <= 10000),
  mentioned_user_ids uuid[] NOT NULL DEFAULT '{}',
  created_at timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
  deleted_at timestamptz(3),
  FOREIGN KEY (project_id, item_id) REFERENCES work_items(project_id, id)
);
CREATE INDEX work_item_comments_by_item ON work_item_comments(project_id, item_id, created_at ASC, id ASC);

CREATE TABLE work_item_checklists (
  id uuid PRIMARY KEY,
  project_id uuid NOT NULL,
  item_id uuid NOT NULL,
  title text NOT NULL CHECK (length(btrim(title)) > 0 AND length(title) <= 240),
  completed boolean NOT NULL DEFAULT false,
  position integer NOT NULL CHECK (position > 0),
  created_at timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (project_id, item_id) REFERENCES work_items(project_id, id)
);
CREATE INDEX work_item_checklists_by_item ON work_item_checklists(project_id, item_id, position, id);

ALTER TABLE project_tokens
  ADD COLUMN allow_comments boolean NOT NULL DEFAULT false;

ALTER TABLE statuses
  ADD COLUMN applicable_types text[] NOT NULL DEFAULT ARRAY['task','requirement','defect']
  CHECK (cardinality(applicable_types) >= 1 AND applicable_types <@ ARRAY['task','requirement','defect']::text[]);

CREATE TABLE project_type_defaults (
  project_id uuid NOT NULL,
  item_type text NOT NULL CHECK (item_type IN ('task','requirement','defect')),
  status_id uuid NOT NULL,
  PRIMARY KEY (project_id, item_type),
  FOREIGN KEY (project_id, status_id) REFERENCES statuses(project_id, id)
);

INSERT INTO project_type_defaults (project_id, item_type, status_id)
SELECT statuses.project_id, types.item_type, statuses.id
FROM statuses
CROSS JOIN (VALUES ('task'), ('requirement'), ('defect')) AS types(item_type)
WHERE statuses.is_default;

CREATE TABLE project_workflow_rules (
  project_id uuid NOT NULL REFERENCES projects(id),
  item_type text NOT NULL CHECK (item_type IN ('task','requirement','defect')),
  enforce_transitions boolean NOT NULL DEFAULT false,
  PRIMARY KEY (project_id, item_type)
);

CREATE TABLE status_transitions (
  project_id uuid NOT NULL,
  item_type text NOT NULL CHECK (item_type IN ('task','requirement','defect')),
  from_status_id uuid NOT NULL,
  to_status_id uuid NOT NULL,
  PRIMARY KEY (project_id, item_type, from_status_id, to_status_id),
  FOREIGN KEY (project_id, from_status_id) REFERENCES statuses(project_id, id),
  FOREIGN KEY (project_id, to_status_id) REFERENCES statuses(project_id, id)
);

CREATE TABLE workflow_templates (
  id uuid PRIMARY KEY,
  project_id uuid REFERENCES projects(id),
  created_by uuid REFERENCES accounts(id),
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  is_builtin boolean NOT NULL DEFAULT false,
  definition jsonb NOT NULL,
  created_at timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
  UNIQUE NULLS NOT DISTINCT (project_id, name)
);

INSERT INTO workflow_templates (id, name, is_builtin, definition) VALUES
  ('00000000-0000-4000-8000-000000000001', '精简三态（默认）', true, '{
    "statuses": [
      {"name":"未开始","category":"unstarted","color":"slate","applicableTypes":["task","requirement","defect"]},
      {"name":"进行中","category":"started","color":"blue","applicableTypes":["task","requirement","defect"]},
      {"name":"已完成","category":"completed","color":"emerald","applicableTypes":["task","requirement","defect"]}
    ],
    "typeDefaults": {"task":"未开始","requirement":"未开始","defect":"未开始"},
    "rules": {"task":false,"requirement":false,"defect":false},
    "transitions": []
  }'),
  ('00000000-0000-4000-8000-000000000002', '标准产研流', true, '{
    "statuses": [
      {"name":"待评估","category":"unstarted","color":"slate","applicableTypes":["task","requirement","defect"]},
      {"name":"待开发","category":"unstarted","color":"indigo","applicableTypes":["task","requirement","defect"]},
      {"name":"开发中","category":"started","color":"blue","applicableTypes":["task","requirement","defect"]},
      {"name":"提测中","category":"started","color":"violet","applicableTypes":["task","requirement","defect"]},
      {"name":"已完成","category":"completed","color":"emerald","applicableTypes":["task","requirement","defect"]}
    ],
    "typeDefaults": {"task":"待评估","requirement":"待评估","defect":"待评估"},
    "rules": {"task":false,"requirement":false,"defect":false},
    "transitions": []
  }'),
  ('00000000-0000-4000-8000-000000000003', '产研分类型流', true, '{
    "statuses": [
      {"name":"待评估","category":"unstarted","color":"slate","applicableTypes":["requirement"]},
      {"name":"待开发","category":"unstarted","color":"indigo","applicableTypes":["requirement"]},
      {"name":"开发中","category":"started","color":"blue","applicableTypes":["requirement"]},
      {"name":"提测中","category":"started","color":"violet","applicableTypes":["requirement"]},
      {"name":"已发布","category":"completed","color":"emerald","applicableTypes":["requirement"]},
      {"name":"待确认","category":"unstarted","color":"amber","applicableTypes":["defect"]},
      {"name":"修复中","category":"started","color":"orange","applicableTypes":["defect"]},
      {"name":"待验证","category":"started","color":"violet","applicableTypes":["defect"]},
      {"name":"已解决","category":"completed","color":"emerald","applicableTypes":["defect"]},
      {"name":"未开始","category":"unstarted","color":"slate","applicableTypes":["task"]},
      {"name":"进行中","category":"started","color":"blue","applicableTypes":["task"]},
      {"name":"已完成","category":"completed","color":"emerald","applicableTypes":["task"]}
    ],
    "typeDefaults": {"task":"未开始","requirement":"待评估","defect":"待确认"},
    "rules": {"task":false,"requirement":true,"defect":true},
    "transitions": [
      {"itemType":"requirement","fromName":"待评估","toName":"待开发"},
      {"itemType":"requirement","fromName":"待开发","toName":"开发中"},
      {"itemType":"requirement","fromName":"开发中","toName":"提测中"},
      {"itemType":"requirement","fromName":"提测中","toName":"已发布"},
      {"itemType":"requirement","fromName":"提测中","toName":"开发中"},
      {"itemType":"requirement","fromName":"已发布","toName":"开发中"},
      {"itemType":"defect","fromName":"待确认","toName":"修复中"},
      {"itemType":"defect","fromName":"修复中","toName":"待验证"},
      {"itemType":"defect","fromName":"待验证","toName":"已解决"},
      {"itemType":"defect","fromName":"待验证","toName":"修复中"},
      {"itemType":"defect","fromName":"已解决","toName":"修复中"}
    ]
  }');

CREATE TABLE project_audit_events (
  id uuid PRIMARY KEY,
  project_id uuid NOT NULL REFERENCES projects(id),
  actor_id uuid NOT NULL REFERENCES accounts(id),
  kind text NOT NULL CHECK (kind IN ('workflow_template_applied')),
  payload jsonb NOT NULL,
  occurred_at timestamptz(3) NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX project_audit_events_by_project ON project_audit_events(project_id, occurred_at DESC, id DESC);

-- Down Migration
DROP TABLE project_audit_events, workflow_templates, status_transitions, project_workflow_rules, project_type_defaults;
ALTER TABLE statuses DROP COLUMN applicable_types;
ALTER TABLE project_tokens DROP COLUMN allow_comments;
DROP TABLE work_item_checklists, work_item_comments;
