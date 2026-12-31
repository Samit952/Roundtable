-- 028: may Claude Code load this project's own settings (hooks, MCP servers, permissions)? You turn it on.
ALTER TABLE tables ADD COLUMN claude_project INTEGER NOT NULL DEFAULT 0;
