-- 014: what the look before a push found (JSON: key and items), while the task waits for your word on it.
ALTER TABLE tasks ADD COLUMN push_hold TEXT;
