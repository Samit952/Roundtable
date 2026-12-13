# Notes for AI helpers

Roundtable is a local web app (Windows first) that lets one person run Claude Code, Codex CLI and the Antigravity CLI on one project. A manager AI, the Chair (Claude Code or Codex only), plans the work into tasks, each seat works in its own git worktree, the Chair checks the result, and each finished task becomes a pull request the user merges.

The full design is in `.claude/PLAN.md`. Comments in the code cite its sections as `A1`..`A15` and `Step N`; look them up there. Read the section before you change the part of the app it covers.

## Section key (PLAN.md Part A)
A1 idea · A2 goals · A3 not in v1 · A4 words · A5 seats and how each CLI is reached · A6 the screen · A7 task states and moves · A8 the Chair: planning, routing, check loop · A9 shared notes · A10 usage meters, alerts, limit fallback · A11 phone notifications (ntfy) · A12 git, worktrees, PRs, auto-merge, conflict fixing, Issues sync · A13 sleep, wake, restarts · A14 safety rules · A15 stack, Windows gotchas, folders, schema. Part D lists open questions to check on a real Windows PC.

## Layout
- `server/`: Hono API on 127.0.0.1, SQLite (`better-sqlite3`, plain SQL migrations in `server/db/migrations`), seats (`server/seats`), runs and worktrees (`server/runs`), the Chair (`server/chair`), usage (`server/usage`), git/GitHub (`server/git`), notifications (`server/notify`), demo mode (`server/demo`).
- `web/`: Vite + React + Tailwind + `@xyflow/react` + TanStack Query. Colours and fonts live in `web/src/tokens.css`; reuse `web/src/components/ui.tsx` and `web/src/lib/meta.ts`.
- `shared/`: types and the model catalog used by both.

## Commands
- `npm.cmd install`, `npm.cmd run dev`, `npm.cmd start` (build + serve), `npm.cmd start -- --demo` (fake seats, no usage).
- `npm.cmd run check` = typecheck + lint + tests. Run it before every commit; `npm.cmd run build` must pass too.
- The owner uses Windows PowerShell, where `.ps1` shims are blocked: give commands as `npm.cmd`, `claude.cmd`, `codex.cmd`, `agy.exe`, `gh`. Quote paths; they can contain spaces.

## Rules that never bend (A14)
1. Listen on `127.0.0.1` only, with the Host header check and the session token.
2. Never read, copy, log or send any AI login token. Only start the official `claude`, `codex` and `agy` programs, unmodified, as child processes.
3. Never push to the base branch (only `rt/...` branches). Merge a PR only when the table's Auto-merge is on, after the A12 recheck.
4. AIs work only in worktrees under `%LOCALAPPDATA%\Roundtable`, never in the user's folder.
5. Scoped permissions by default; "skip all permission prompts" is a per-table opt-in.
6. Never put `.env*` contents or anything secret-looking into prompts or notes.
7. One account per AI; never rotate accounts to stretch limits.

## Code rules
- TypeScript strict. Shared types go in `shared/types.ts`.
- Never put task text on a command line: write it to `.roundtable/TASK.md` and pass the fixed short prompt (A15). The Chair gets its request on stdin.
- Spawn `.cmd` shims through `cmd.exe /d /s /c`, find binaries with `where.exe`, kill process trees with `taskkill /T /F`.
- Keep the current design and every working feature when fixing something. Windows first, but keep it cross-platform.
- Never commit `.env*`, databases, `node_modules`, `dist`, or anything from `%LOCALAPPDATA%\Roundtable`.
- The repo is public: keep personal details (names, emails, private paths) out of code, docs and commits. AI-helper notes belong in this `.claude/` folder, not at the top level or in code comments.
- When you learn a fact that answers a Part D question or corrects A5, update `.claude/PLAN.md` in the same change.
- Keep replies plain and short: say what changed and how to test it.
