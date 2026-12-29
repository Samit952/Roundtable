-- 013: when you last pressed "It's back" for a seat. A meter at 100% read before that no longer counts.
ALTER TABLE seat_limits ADD COLUMN back_at TEXT;
