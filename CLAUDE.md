# CLAUDE.md

Guidance for Claude Code (and other AI assistants) working in this repo.

## What this is
**Roundtable**: a local web app (Windows first) that lets one person direct several AIs at the same project. Each AI has a seat and a role. A manager AI (the Chair) plans and checks the work. Results come back as pull requests the user merges. The full spec and the build steps are in `PLAN.md`. Read it first.

## How we work
- Build **one step of PLAN.md Part B at a time**. Don't start the next step unless asked. If a step is too big, say so and split it.
- When you learn something that answers a question in PLAN.md Part D, or a fact in A5 turns out wrong, update PLAN.md in the same change.
- The user is on Windows PowerShell, where `.ps1` shims are blocked. Use `npm.cmd`, `claude.cmd`, `gh`, `agy.cmd` (or the `.exe`), `codex.cmd` in commands you give them.
- Paths can contain spaces (`OneDrive\Desktop\Claude For Fun\...`). Always quote paths.
- For any UI, styling, layout or visual work, use the **Hallmark** design skill (nutlope/hallmark). If it isn't installed: `npx skills add nutlope/hallmark -g`.
- Keep replies plain and short. Say what changed and how to test it.

## Commands (once Step 1 exists)
- `npm.cmd install`, `npm.cmd run dev` (dev server + web), `npm.cmd start` (build + serve, opens the browser)
- `npm.cmd run check`: typecheck + lint + tests. Run it before every commit.
- `npm.cmd run prototype`: the clickable UI mockup in `prototype/` (its own package, fake data, no server). First time: `npm.cmd --prefix prototype install`. It's the design target for `web/`; don't change its design without being asked.

## Rules
- TypeScript strict. Types shared by server and web live in `shared/types.ts`.
- Safety rules in PLAN.md A14 are non-negotiable: listen on 127.0.0.1 only with the token and Host check; never read, copy, log or send any AI login token (only start the official `claude` / `agy` / `codex` programs, unmodified); never push to the base branch, and merge a PR only with the table's Auto-merge opt-in after the A12 recheck; AIs work only in worktrees under `%LOCALAPPDATA%\Roundtable`; scoped permissions by default; never put `.env*` contents into prompts or notes.
- Never put task text on a command line. Write it to `.roundtable/TASK.md` and pass the short fixed prompt (PLAN.md A15).
- Spawn `.cmd` shims through `cmd.exe /d /s /c`, find binaries with `where.exe`, and kill process trees with `taskkill /T /F`.
- Never commit `.env*`, databases, `node_modules`, `dist`, or anything from `%LOCALAPPDATA%\Roundtable`.
- Keep this repo free of personal details (names, emails, private paths) outside PLAN.md's owner line, because it goes public later.
