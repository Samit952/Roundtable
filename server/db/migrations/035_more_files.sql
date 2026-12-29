-- 035: a run's list of changed files stops at 200. How many more it changed than are listed.
ALTER TABLE runs ADD COLUMN more_files INTEGER NOT NULL DEFAULT 0;
