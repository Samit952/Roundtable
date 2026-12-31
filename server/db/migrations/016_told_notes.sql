-- 016: which notes the AI has had. checks.told_run_id is the run whose TASK.md held a
-- check's feedback (or yours); the AI has had it once that run finished. checks.outdated
-- marks a Chair verdict from before you changed the task's text or approved the work.
ALTER TABLE checks ADD COLUMN told_run_id INTEGER;
ALTER TABLE checks ADD COLUMN outdated INTEGER NOT NULL DEFAULT 0;

-- Until now only a task's newest check was ever told: the older ones count as told (0 = by
-- a run nobody remembers), the newest when a later run finished.
UPDATE checks SET told_run_id = 0 WHERE id NOT IN (SELECT MAX(id) FROM checks GROUP BY task_id);
UPDATE checks SET told_run_id = (
  SELECT MAX(r.id) FROM runs r WHERE r.task_id = checks.task_id AND r.id > COALESCE(checks.run_id, 0) AND r.status = 'finished'
) WHERE told_run_id IS NULL;
