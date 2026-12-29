-- 015: the highest task number ever given out, so a deleted task's number is never used again.
-- Its folder, branch, issue and any plan that names it stay its own.
CREATE TABLE task_numbers (
  one  INTEGER PRIMARY KEY CHECK (one = 1),
  last INTEGER NOT NULL
);
INSERT INTO task_numbers (one, last)
  SELECT 1, MAX(COALESCE((SELECT MAX(id) FROM tasks), 0), COALESCE((SELECT MAX(task_id) FROM run_outcomes), 0));
