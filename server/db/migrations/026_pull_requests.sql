-- 026: what GitHub last said about a task's pull request (PrState in shared/types.ts), so the
-- page can tell an open one from one that was closed, conflicts or is merged. NULL = not asked yet.
ALTER TABLE tasks ADD COLUMN pr_state TEXT;
-- A Done task counts as merged when Roundtable's log says it saw the merge. The rest is asked again.
UPDATE tasks SET pr_state = 'merged' WHERE state = 'done' AND pr_url IS NOT NULL AND EXISTS (
  SELECT 1 FROM runs r JOIN run_events e ON e.run_id = r.id WHERE r.task_id = tasks.id AND e.data LIKE '%The pull request was merged on GitHub. Done.%'
);
