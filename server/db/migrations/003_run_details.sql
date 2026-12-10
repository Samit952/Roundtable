-- What each run did, so the drawer can show past runs after a reload:
-- its branch, the commits it covered, the files it changed, and why it failed.
ALTER TABLE runs ADD COLUMN branch TEXT;
ALTER TABLE runs ADD COLUMN base_sha TEXT;                  -- HEAD before the seat started
ALTER TABLE runs ADD COLUMN head_sha TEXT;                  -- HEAD after the leftover commit
ALTER TABLE runs ADD COLUMN files TEXT NOT NULL DEFAULT '[]'; -- JSON [{status, path}]
ALTER TABLE runs ADD COLUMN error TEXT;                     -- plain-words reason, NULL when fine

-- The "## For the team" note a run left.
ALTER TABLE notes ADD COLUMN run_id INTEGER REFERENCES runs(id) ON DELETE SET NULL;
CREATE INDEX notes_run ON notes (run_id);
