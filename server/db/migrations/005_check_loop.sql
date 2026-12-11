-- 005: the check loop (Step 9, A8).

-- The model the Chair checks with (A8: stronger than planning, default Sonnet).
ALTER TABLE tables ADD COLUMN check_model TEXT NOT NULL DEFAULT 'sonnet';
-- 1 = run `npm ci` (or `npm install`) in the worktree before the check command when
-- package.json is there and node_modules isn't (A12).
ALTER TABLE tables ADD COLUMN install_first INTEGER NOT NULL DEFAULT 1;

-- Who wrote a check row: the check loop ('check') or the user's own feedback ('user').
ALTER TABLE checks ADD COLUMN source TEXT NOT NULL DEFAULT 'check';
-- Why a check couldn't give a verdict (the Chair failed, ...). NULL when it did.
ALTER TABLE checks ADD COLUMN error TEXT;
