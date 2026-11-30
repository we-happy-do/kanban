-- Up Migration
CREATE TABLE bootstrap_probe (value text NOT NULL);

-- Down Migration
DROP TABLE bootstrap_probe;
