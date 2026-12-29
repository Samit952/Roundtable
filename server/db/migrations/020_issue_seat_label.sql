-- 020: the seat: label an issue had when Roundtable last read it. Only a label that is new
-- since then starts a task, so one you took the AI off again stays as you left it.
ALTER TABLE issue_links ADD COLUMN seat_label TEXT;
