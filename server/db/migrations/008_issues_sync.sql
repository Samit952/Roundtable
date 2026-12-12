-- 008: GitHub Issues sync (A12). tables.issues_sync and tasks.issue_number
-- exist since 001. issue_links remembers every issue a table knows about,
-- also after its task is deleted, so an issue is never imported twice.
ALTER TABLE tables ADD COLUMN issues_error TEXT;   -- the last sync problem, shown as a small warning
ALTER TABLE tables ADD COLUMN issues_since TEXT;   -- tasks made before this get no issue (no back-fill)
ALTER TABLE tasks ADD COLUMN issue_url TEXT;

UPDATE tables SET issues_since = strftime('%Y-%m-%dT%H:%M:%fZ', 'now');

CREATE TABLE issue_links (
  table_id INTEGER NOT NULL REFERENCES tables(id) ON DELETE CASCADE,
  number   INTEGER NOT NULL,
  task_id  INTEGER,                        -- null once the task is deleted
  url      TEXT    NOT NULL,
  imported INTEGER NOT NULL DEFAULT 0,     -- 1 = opened on GitHub, 0 = opened by Roundtable
  closed   INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (table_id, number)
);
