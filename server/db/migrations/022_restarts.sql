-- 022: what a restart needs to know about a run that was going (A13). pid_at: when its
-- program was started, since the system gives a number to another program later.
-- stopping: you pressed Stop, so it is never picked up again.
ALTER TABLE runs ADD COLUMN pid_at TEXT;
ALTER TABLE runs ADD COLUMN stopping INTEGER NOT NULL DEFAULT 0;
