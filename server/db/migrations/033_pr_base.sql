-- 033: the branch a task's pull request goes into, when that was changed on GitHub to another one
-- than the task started from. NULL = the task's own base branch, or not asked yet.
ALTER TABLE tasks ADD COLUMN pr_base TEXT;
