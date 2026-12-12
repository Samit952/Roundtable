-- 009: resuming interrupted runs (A13). A run that picks up after Roundtable
-- stopped or the computer slept says why; a streak of these stops after two.
ALTER TABLE runs ADD COLUMN resumed_after TEXT; -- 'restart' | 'wake'
