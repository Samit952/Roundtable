-- 032: what stays of a run whose task is deleted: its number, so no later run gets it, and what
-- the usage meters need (the runs of today, Claude Code's newest usage line, Codex's session).
-- Nothing of the task. Kept for 30 days, like chair_calls.
CREATE TABLE deleted_runs (
  id         INTEGER PRIMARY KEY,
  seat       TEXT NOT NULL,
  status     TEXT NOT NULL,
  session_id TEXT,
  started_at TEXT NOT NULL,
  rate_limit TEXT,                                          -- the data of its last rate_limit event
  rate_at    TEXT
);
-- A trigger, so that it also runs when the task or the table takes its runs along.
CREATE TRIGGER runs_keep_deleted BEFORE DELETE ON runs BEGIN
  DELETE FROM deleted_runs WHERE started_at < strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-30 days') AND id < (SELECT MAX(id) FROM deleted_runs);
  INSERT OR REPLACE INTO deleted_runs (id, seat, status, session_id, started_at, rate_limit, rate_at)
    SELECT OLD.id, OLD.seat, OLD.status, OLD.session_id, OLD.started_at, e.data, e.ts
      FROM (SELECT 1) LEFT JOIN run_events e ON e.id = (SELECT MAX(id) FROM run_events WHERE run_id = OLD.id AND kind = 'rate_limit');
END;
