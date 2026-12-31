-- 031: how many labeled issues the last import left alone, because somebody outside the project wrote them.
ALTER TABLE tables ADD COLUMN issues_skipped INTEGER NOT NULL DEFAULT 0;
