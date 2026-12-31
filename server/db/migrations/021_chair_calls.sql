-- 021: every call to the Chair, so it counts like a run: which AI answered, and the usage
-- line it printed (Claude Code). Nothing of what was asked or answered.
CREATE TABLE chair_calls (
  id INTEGER PRIMARY KEY,
  seat TEXT NOT NULL,
  rate_limit TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX chair_calls_seat ON chair_calls (seat, created_at);
