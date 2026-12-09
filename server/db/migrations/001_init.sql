-- 001: the tables from PLAN.md A15.
-- Times are ISO-8601 UTC text. JSON columns hold arrays/objects as text.

-- A table is one connected project (a git repo, optionally on GitHub).
CREATE TABLE tables (
  id               INTEGER PRIMARY KEY,
  name             TEXT    NOT NULL,
  path             TEXT    NOT NULL UNIQUE,
  github_repo      TEXT,                                  -- "owner/name", NULL when local only
  base_branch      TEXT    NOT NULL DEFAULT 'main',
  check_command    TEXT,
  chair_seat       TEXT    NOT NULL DEFAULT 'claude',
  checker          TEXT    NOT NULL DEFAULT 'chair' CHECK (checker IN ('chair', 'me')),
  max_rounds       INTEGER NOT NULL DEFAULT 3,
  limit_fallback   TEXT    NOT NULL DEFAULT 'ask' CHECK (limit_fallback IN ('move', 'wait', 'ask')),
  skip_permissions INTEGER NOT NULL DEFAULT 0,             -- opt-in, A14 rule 5
  issues_sync      INTEGER NOT NULL DEFAULT 1,
  created_at       TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- One AI at a table, with a role.
CREATE TABLE seats (
  id               INTEGER PRIMARY KEY,
  table_id         INTEGER NOT NULL REFERENCES tables(id) ON DELETE CASCADE,
  seat             TEXT    NOT NULL CHECK (seat IN ('claude', 'agy', 'agy-app', 'gemini-app', 'chatgpt')),
  role             TEXT    NOT NULL DEFAULT '',
  enabled          INTEGER NOT NULL DEFAULT 1,
  alert_thresholds TEXT    NOT NULL DEFAULT '[75,90]',     -- JSON array of percentages
  stop_threshold   INTEGER NOT NULL DEFAULT 90,
  out_until        TEXT,                                  -- "I hit the limit" return time
  UNIQUE (table_id, seat)
);

CREATE TABLE tasks (
  id             INTEGER PRIMARY KEY,
  table_id       INTEGER NOT NULL REFERENCES tables(id) ON DELETE CASCADE,
  title          TEXT    NOT NULL,
  details        TEXT    NOT NULL DEFAULT '',
  seat           TEXT    CHECK (seat IS NULL OR seat IN ('claude', 'agy', 'agy-app', 'gemini-app', 'chatgpt')),
  why_this_seat  TEXT,
  state          TEXT    NOT NULL DEFAULT 'todo' CHECK (state IN
                   ('todo', 'working', 'checking', 'needs_you', 'review', 'waiting_for_limit', 'done', 'failed')),
  acceptance     TEXT    NOT NULL DEFAULT '[]',             -- JSON array of criteria
  checker        TEXT    CHECK (checker IS NULL OR checker IN ('chair', 'me')),  -- NULL = table default
  limit_fallback TEXT    CHECK (limit_fallback IS NULL OR limit_fallback IN ('move', 'wait', 'ask')),
  round          INTEGER NOT NULL DEFAULT 0,
  branch         TEXT,
  worktree_path  TEXT,
  pr_url         TEXT,
  issue_number   INTEGER,
  created_at     TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at     TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX tasks_table_state ON tasks (table_id, state);

-- "task_id waits for depends_on".
CREATE TABLE task_deps (
  task_id    INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  depends_on INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  PRIMARY KEY (task_id, depends_on),
  CHECK (task_id <> depends_on)
);

-- One attempt by a seat at a task.
CREATE TABLE runs (
  id            INTEGER PRIMARY KEY,
  task_id       INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  seat          TEXT    NOT NULL,
  round         INTEGER NOT NULL DEFAULT 1,
  status        TEXT    NOT NULL DEFAULT 'running' CHECK (status IN
                  ('running', 'finished', 'failed', 'stopped', 'interrupted')),
  pid           INTEGER,
  session_id    TEXT,                                     -- claude session / agy conversation id
  worktree_path TEXT,
  exit_code     INTEGER,
  summary       TEXT,
  started_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ended_at      TEXT
);
CREATE INDEX runs_task ON runs (task_id);
CREATE INDEX runs_status ON runs (status);

-- Log lines / parsed stream events of a run.
CREATE TABLE run_events (
  id     INTEGER PRIMARY KEY,
  run_id INTEGER NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  ts     TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  kind   TEXT    NOT NULL,
  data   TEXT    NOT NULL                                 -- JSON
);
CREATE INDEX run_events_run ON run_events (run_id, id);

-- The check command result plus the Checker's verdict for one round.
CREATE TABLE checks (
  id             INTEGER PRIMARY KEY,
  task_id        INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  run_id         INTEGER REFERENCES runs(id) ON DELETE SET NULL,
  round          INTEGER NOT NULL,
  command        TEXT,
  command_passed INTEGER,
  command_output TEXT,
  checker        TEXT    NOT NULL CHECK (checker IN ('chair', 'me')),
  pass           INTEGER,
  problems       TEXT    NOT NULL DEFAULT '[]',             -- JSON array
  feedback       TEXT,
  created_at     TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX checks_task ON checks (task_id);

-- Shared team notes (A9).
CREATE TABLE notes (
  id         INTEGER PRIMARY KEY,
  table_id   INTEGER NOT NULL REFERENCES tables(id) ON DELETE CASCADE,
  task_id    INTEGER REFERENCES tasks(id) ON DELETE SET NULL,
  seat       TEXT,                                        -- NULL = written by the user
  text       TEXT    NOT NULL,
  created_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX notes_table ON notes (table_id, id);

-- Usage is per AI account, not per table.
CREATE TABLE usage_readings (
  id              INTEGER PRIMARY KEY,
  seat            TEXT    NOT NULL,
  period          TEXT    NOT NULL,                       -- 'five_hour', 'seven_day', 'day', ...
  used_percentage REAL,
  resets_at       TEXT,
  source          TEXT    NOT NULL,                       -- where the number came from
  read_at         TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX usage_readings_seat ON usage_readings (seat, period, read_at);

-- Each alert level fires once per usage window.
CREATE TABLE alerts_sent (
  id         INTEGER PRIMARY KEY,
  seat       TEXT    NOT NULL,
  period     TEXT    NOT NULL,
  period_key TEXT    NOT NULL,                            -- identifies the window, e.g. its reset time
  level      INTEGER NOT NULL,
  sent_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (seat, period, period_key, level)
);

-- App-wide settings as key -> JSON value.
CREATE TABLE settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
