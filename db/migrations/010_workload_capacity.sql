-- Up Migration
ALTER TABLE workspace
  ADD COLUMN default_monthly_capacity numeric(5,2) NOT NULL DEFAULT 21.00
    CHECK (default_monthly_capacity > 0 AND default_monthly_capacity <= 31),
  ADD COLUMN default_weekly_capacity numeric(4,2) NOT NULL DEFAULT 5.00
    CHECK (default_weekly_capacity > 0 AND default_weekly_capacity <= 7);

CREATE TABLE workspace_month_capacities (
  month char(7) PRIMARY KEY CHECK (month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  working_days numeric(5,2) NOT NULL CHECK (working_days > 0 AND working_days <= 31),
  updated_by uuid REFERENCES accounts(id),
  updated_at timestamptz(3) NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE member_month_capacities (
  user_id uuid NOT NULL REFERENCES accounts(id),
  month char(7) NOT NULL CHECK (month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  available_days numeric(5,2) NOT NULL CHECK (available_days >= 0 AND available_days <= 31),
  note text NOT NULL DEFAULT '' CHECK (length(note) <= 120),
  updated_by uuid REFERENCES accounts(id),
  updated_at timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (user_id, month)
);
CREATE INDEX member_month_capacities_month_idx ON member_month_capacities(month, user_id);

-- Down Migration
DROP TABLE member_month_capacities, workspace_month_capacities;
ALTER TABLE workspace
  DROP COLUMN default_weekly_capacity,
  DROP COLUMN default_monthly_capacity;
