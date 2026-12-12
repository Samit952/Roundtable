-- roundtable: foreign-keys-off
-- 006: the seats become Claude Code, the Antigravity CLI and the Codex CLI, all
-- automatic. The Antigravity app, Gemini app and ChatGPT seats are retired, and
-- tables get the opt-in auto-merge setting.
--
-- SQLite can't change a CHECK constraint in place, so `seats` and `tasks` are
-- rebuilt (the "12 steps" from sqlite.org/lang_altertable.html). The runner
-- turns foreign keys off around this file and runs `PRAGMA foreign_key_check`
-- before it commits, so dropping `tasks` can't cascade into runs, checks or notes.

-- Handoff and hands-on runs waiting for the user end here: their seats are gone.
UPDATE runs
   SET status = 'stopped',
       error = 'This seat was removed from Roundtable. Pick another seat and start the task again.',
       ended_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
 WHERE status = 'running' AND seat IN ('agy-app', 'gemini-app', 'chatgpt');
UPDATE tasks
   SET state = 'failed'
 WHERE state = 'working' AND seat IN ('agy-app', 'gemini-app', 'chatgpt');

CREATE TABLE seats_new (
  id               INTEGER PRIMARY KEY,
  table_id         INTEGER NOT NULL REFERENCES tables(id) ON DELETE CASCADE,
  seat             TEXT    NOT NULL CHECK (seat IN ('claude', 'agy', 'codex')),
  role             TEXT    NOT NULL DEFAULT '',
  enabled          INTEGER NOT NULL DEFAULT 1,
  alert_thresholds TEXT    NOT NULL DEFAULT '[75,90]',
  stop_threshold   INTEGER NOT NULL DEFAULT 90,
  out_until        TEXT,
  UNIQUE (table_id, seat)
);
INSERT INTO seats_new (id, table_id, seat, role, enabled, alert_thresholds, stop_threshold, out_until)
  SELECT id, table_id, seat, role, enabled, alert_thresholds, stop_threshold, out_until
    FROM seats WHERE seat IN ('claude', 'agy');
-- Antigravity's role now also covers research, ideas and captions (the Gemini app's old job),
-- unless the user wrote their own.
UPDATE seats_new SET role = 'Videos, media scripts, research, ideas and captions'
 WHERE seat = 'agy' AND role = 'Videos, media scripts, Gemini-model work';
INSERT INTO seats_new (table_id, seat, role, enabled)
  SELECT id, 'codex', 'Second coder: fixes, tests, small features', 1 FROM tables;
DROP TABLE seats;
ALTER TABLE seats_new RENAME TO seats;

CREATE TABLE tasks_new (
  id             INTEGER PRIMARY KEY,
  table_id       INTEGER NOT NULL REFERENCES tables(id) ON DELETE CASCADE,
  title          TEXT    NOT NULL,
  details        TEXT    NOT NULL DEFAULT '',
  seat           TEXT    CHECK (seat IS NULL OR seat IN ('claude', 'agy', 'codex')),
  why_this_seat  TEXT,
  state          TEXT    NOT NULL DEFAULT 'todo' CHECK (state IN
                   ('todo', 'working', 'checking', 'needs_you', 'review', 'waiting_for_limit', 'done', 'failed')),
  acceptance     TEXT    NOT NULL DEFAULT '[]',
  checker        TEXT    CHECK (checker IS NULL OR checker IN ('chair', 'me')),
  limit_fallback TEXT    CHECK (limit_fallback IS NULL OR limit_fallback IN ('move', 'wait', 'ask')),
  round          INTEGER NOT NULL DEFAULT 0,
  branch         TEXT,
  worktree_path  TEXT,
  pr_url         TEXT,
  issue_number   INTEGER,
  created_at     TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at     TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  chair_fills    INTEGER NOT NULL DEFAULT 0,
  queued         INTEGER NOT NULL DEFAULT 0,
  plan_id        INTEGER REFERENCES plans(id) ON DELETE SET NULL
);
-- Tasks of a retired seat keep everything but the seat: "Chair picks" until you choose one.
INSERT INTO tasks_new (id, table_id, title, details, seat, why_this_seat, state, acceptance, checker, limit_fallback,
                       round, branch, worktree_path, pr_url, issue_number, created_at, updated_at, chair_fills, queued, plan_id)
  SELECT id, table_id, title, details,
         CASE WHEN seat IN ('claude', 'agy') THEN seat ELSE NULL END,
         CASE WHEN seat IN ('claude', 'agy') THEN why_this_seat ELSE NULL END,
         state, acceptance, checker, limit_fallback,
         round, branch, worktree_path, pr_url, issue_number, created_at, updated_at, chair_fills,
         CASE WHEN seat IN ('claude', 'agy') OR seat IS NULL THEN queued ELSE 0 END,
         plan_id
    FROM tasks;
DROP TABLE tasks;
ALTER TABLE tasks_new RENAME TO tasks;
CREATE INDEX tasks_table_state ON tasks (table_id, state);

-- Opt-in (default off): merge the pull request once the check passed and GitHub's own checks are green.
ALTER TABLE tables ADD COLUMN auto_merge INTEGER NOT NULL DEFAULT 0;
