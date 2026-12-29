-- 029: the last line Roundtable said about something on a task (its pull request's conflict, why
-- auto-merge waits), so that it is said once, and not again after every start.
CREATE TABLE task_said (
  task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  about TEXT NOT NULL,
  text TEXT NOT NULL,
  PRIMARY KEY (task_id, about)
);
