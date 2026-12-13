-- 010: cost-aware routing. Each seat gets a model and effort setting, the Chair
-- gets an effort per job, tasks get a kind and difficulty (and an optional pinned
-- model and effort), runs remember what they ran with and what they used, and
-- run_outcomes keeps one row per judged run, for the router and for export.

-- A seat's model and effort: 'auto' (Roundtable picks per task), 'default' (no flag), or a value.
ALTER TABLE seats ADD COLUMN model TEXT NOT NULL DEFAULT 'auto';
ALTER TABLE seats ADD COLUMN effort TEXT NOT NULL DEFAULT 'auto';

-- The Chair's effort when planning and checking. NULL = the CLI's default.
ALTER TABLE tables ADD COLUMN plan_effort TEXT;
ALTER TABLE tables ADD COLUMN check_effort TEXT;
-- 'save' | 'balanced' | 'quality': how the router trades usage against quality.
ALTER TABLE tables ADD COLUMN routing_mode TEXT NOT NULL DEFAULT 'balanced';
-- The Antigravity CLI can't be the Chair (it takes no request on stdin); tables that
-- had it go back to Claude Code with its default models.
UPDATE tables SET chair_seat = 'claude', plan_model = 'haiku', check_model = 'sonnet' WHERE chair_seat NOT IN ('claude', 'codex');

-- What kind of work a task is and how hard (NULL = not known yet), and a pinned model or effort (NULL = not pinned).
ALTER TABLE tasks ADD COLUMN kind TEXT;
ALTER TABLE tasks ADD COLUMN difficulty TEXT;
ALTER TABLE tasks ADD COLUMN model TEXT;
ALTER TABLE tasks ADD COLUMN effort TEXT;

-- What a run ran with, why, and what it used (as its seat reported it).
ALTER TABLE runs ADD COLUMN model TEXT;
ALTER TABLE runs ADD COLUMN effort TEXT;
ALTER TABLE runs ADD COLUMN route_why TEXT;
ALTER TABLE runs ADD COLUMN usage TEXT;          -- JSON TokenUsage
ALTER TABLE runs ADD COLUMN turns INTEGER;
ALTER TABLE runs ADD COLUMN duration_ms INTEGER;
ALTER TABLE runs ADD COLUMN lines_added INTEGER;
ALTER TABLE runs ADD COLUMN lines_removed INTEGER;

-- One row per run that got a verdict. No foreign keys on purpose: the rows outlive
-- deleted tasks, so the record of what worked keeps growing (docs/ROUTING-DATA.md).
CREATE TABLE run_outcomes (
  id              INTEGER PRIMARY KEY,
  run_id          INTEGER NOT NULL UNIQUE,
  task_id         INTEGER NOT NULL,
  table_id        INTEGER NOT NULL,
  seat            TEXT    NOT NULL,
  model           TEXT,                                   -- NULL = the CLI's default
  effort          TEXT,
  kind            TEXT,
  difficulty      TEXT,
  round           INTEGER NOT NULL,
  -- pass | fail_check | fail_run | limit | user_approved | user_rejected
  result          TEXT    NOT NULL,
  routing_mode    TEXT,
  chair_seat      TEXT,
  check_model     TEXT,
  command_passed  INTEGER,                                -- the check command: 1, 0, or NULL (none ran)
  problems        INTEGER NOT NULL DEFAULT 0,
  duration_ms     INTEGER,
  turns           INTEGER,
  input_tokens    INTEGER,
  output_tokens   INTEGER,
  cached_tokens   INTEGER,
  reasoning_tokens INTEGER,
  cost_usd        REAL,
  files_changed   INTEGER,
  lines_added     INTEGER,
  lines_removed   INTEGER,
  title           TEXT    NOT NULL DEFAULT '',            -- secrets hidden
  details         TEXT    NOT NULL DEFAULT '',            -- secrets hidden, cut to 4000 characters
  created_at      TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at      TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX run_outcomes_route ON run_outcomes (seat, model, effort, kind, difficulty);
