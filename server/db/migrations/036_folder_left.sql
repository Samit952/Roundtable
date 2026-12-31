-- 036: files no commit holds that were in a task's folder when its last check was made, with
-- their size and dates (JSON). Approve commits what is new or different since then. NULL: not noted.
ALTER TABLE tasks ADD COLUMN folder_left TEXT;
