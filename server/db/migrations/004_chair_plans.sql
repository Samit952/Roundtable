-- 004: the Chair (Step 5). Plans it makes, the chat thread, and which tasks
-- start by themselves once they are ready.

-- One request to the Chair: a goal to plan, or one-line tasks to fill in.
CREATE TABLE plans (
  id         INTEGER PRIMARY KEY,
  table_id   INTEGER NOT NULL REFERENCES tables(id) ON DELETE CASCADE,
  kind       TEXT    NOT NULL CHECK (kind IN ('goal', 'fill')),
  goal       TEXT    NOT NULL,                            -- what the user asked (fill: a short description)
  seat       TEXT    NOT NULL,                            -- the Chair seat that planned it
  model      TEXT,
  status     TEXT    NOT NULL DEFAULT 'planning' CHECK (status IN
               ('planning', 'ready', 'approved', 'cancelled', 'failed')),
  draft      TEXT,                                        -- JSON: the validated plan
  error      TEXT,
  created_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX plans_table ON plans (table_id, status);

-- The thread above the chat bar.
CREATE TABLE chat_messages (
  id         INTEGER PRIMARY KEY,
  table_id   INTEGER NOT NULL REFERENCES tables(id) ON DELETE CASCADE,
  role       TEXT    NOT NULL CHECK (role IN ('user', 'chair')),
  text       TEXT    NOT NULL,
  plan_id    INTEGER REFERENCES plans(id) ON DELETE SET NULL,
  task_id    INTEGER REFERENCES tasks(id) ON DELETE SET NULL,
  created_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX chat_messages_table ON chat_messages (table_id, id);

-- The model the Chair plans with (A8: the cheapest good one).
ALTER TABLE tables ADD COLUMN plan_model TEXT NOT NULL DEFAULT 'haiku';

-- 1 = start by itself once what it waits for is Done and its seat is free.
-- Set by approving a plan and by "@seat ..." in the chat bar; cleared when it starts.
ALTER TABLE tasks ADD COLUMN queued INTEGER NOT NULL DEFAULT 0;
ALTER TABLE tasks ADD COLUMN plan_id INTEGER REFERENCES plans(id) ON DELETE SET NULL;
