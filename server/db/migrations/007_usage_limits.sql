-- 007: usage limits (A10). Usage is per AI account, not per table, so a
-- seat's "out of usage" state and its alert levels are kept once per seat
-- here. The per-table seats columns alert_thresholds, stop_threshold and
-- out_until from 001 stay unused. "Stop assigning at" lives in settings
-- under 'usage.stopAt'.
CREATE TABLE seat_limits (
  seat         TEXT    PRIMARY KEY,
  alert_levels TEXT    NOT NULL DEFAULT '[75,90]',          -- JSON array of percentages
  out_until    TEXT,                                        -- the seat has no usage until then
  out_reason   TEXT,
  out_manual   INTEGER NOT NULL DEFAULT 0                   -- set with "I hit the limit"
);

-- What the right panel shows for each alert, until its window resets or it is dismissed.
ALTER TABLE alerts_sent ADD COLUMN text TEXT NOT NULL DEFAULT '';
ALTER TABLE alerts_sent ADD COLUMN expires_at TEXT;
ALTER TABLE alerts_sent ADD COLUMN dismissed INTEGER NOT NULL DEFAULT 0;
