-- 025: checks that go on by themselves. runs.check_cut: Roundtable was closed while it
-- checked this run, so the check starts again, once. tasks.check_later: the run that waits
-- in Needs you for the Chair, which was out of usage; it is checked when the Chair is back.
ALTER TABLE runs ADD COLUMN check_cut INTEGER NOT NULL DEFAULT 0;
ALTER TABLE tasks ADD COLUMN check_later INTEGER;
