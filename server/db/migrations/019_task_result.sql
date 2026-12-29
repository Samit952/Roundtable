-- 019: how a finished task's work left Roundtable (A8): 'pr', 'pushed', 'local' (only a
-- branch in the project) or 'nothing' (no files changed). NULL = not finished, or from
-- before this: then it is read from the files its runs changed.
ALTER TABLE tasks ADD COLUMN result TEXT;
