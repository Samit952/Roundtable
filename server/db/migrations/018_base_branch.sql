-- 018: 1 once you picked the base branch in Table settings, so nothing changes it by itself after that.
ALTER TABLE tables ADD COLUMN base_picked INTEGER NOT NULL DEFAULT 0;
