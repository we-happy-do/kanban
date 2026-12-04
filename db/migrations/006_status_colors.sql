-- Up Migration
ALTER TABLE statuses
  ADD COLUMN color text CHECK (color IS NULL OR color IN ('slate','blue','indigo','violet','emerald','amber','orange','rose'));

-- Down Migration
ALTER TABLE statuses
  DROP COLUMN color;
