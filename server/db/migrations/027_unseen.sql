-- 027: files whose changes were too long to show the Chair in full (a JSON list), so that the
-- log, the pull request and auto-merge can say so. NULL = it saw everything, or from before this.
ALTER TABLE checks ADD COLUMN unseen TEXT;
