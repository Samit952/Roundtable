-- 024: the branch a task's own branch was made from. Its pull request goes there, also after you
-- pick another base branch for the table. NULL = not started yet. Until now a table's never changed.
ALTER TABLE tasks ADD COLUMN base_branch TEXT;
UPDATE tasks SET base_branch = (SELECT base_branch FROM tables WHERE tables.id = tasks.table_id) WHERE branch IS NOT NULL;
