-- Up Migration
CREATE TABLE work_item_attachments (
  id uuid PRIMARY KEY,
  project_id uuid NOT NULL,
  item_id uuid NOT NULL,
  uploaded_by uuid NOT NULL REFERENCES accounts(id),
  filename text NOT NULL CHECK (length(btrim(filename)) BETWEEN 1 AND 200),
  mime_type text NOT NULL CHECK (length(btrim(mime_type)) BETWEEN 1 AND 120),
  size_bytes integer NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 10485760),
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  created_at timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (project_id, item_id) REFERENCES work_items(project_id, id)
);

CREATE INDEX work_item_attachments_by_item
  ON work_item_attachments(project_id, item_id, created_at ASC, id ASC);

CREATE TABLE attachment_blobs (
  attachment_id uuid PRIMARY KEY REFERENCES work_item_attachments(id) ON DELETE CASCADE,
  content bytea NOT NULL CHECK (octet_length(content) > 0 AND octet_length(content) <= 10485760)
);

-- Down Migration
DROP TABLE attachment_blobs;
DROP TABLE work_item_attachments;
