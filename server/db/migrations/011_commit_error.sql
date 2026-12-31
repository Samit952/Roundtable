-- 011: a run whose leftover work git refused to commit (a hook, signing, no name and
-- email) keeps git's reason until a later commit works. NULL = everything is committed.
ALTER TABLE runs ADD COLUMN commit_error TEXT;
