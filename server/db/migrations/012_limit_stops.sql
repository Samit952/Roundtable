-- 012: a task's limit stops in a row with little done in between, so it ends in Failed
-- instead of being started for ever.
ALTER TABLE tasks ADD COLUMN limit_stops INTEGER NOT NULL DEFAULT 0;
