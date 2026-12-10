-- A one-line task the Chair will turn into a full title, details, seat and
-- done-when list (Step 5), shown for approval before anything runs.
ALTER TABLE tasks ADD COLUMN chair_fills INTEGER NOT NULL DEFAULT 0;
