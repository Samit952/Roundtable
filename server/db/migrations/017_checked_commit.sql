-- 017: the commit a check was made on, so auto-merge merges that one and no other (A12).
-- NULL for checks from before this: those are checked again before a merge.
ALTER TABLE checks ADD COLUMN commit_sha TEXT;
