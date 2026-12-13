# Roundtable

Roundtable puts several AI coding agents at one table and has them work on the same project together.

Each AI gets a **seat** with a **role**: Claude Code for the website, the Antigravity CLI for writing and research, the Codex CLI for tests and fixes. You ask for something in plain words, and the **Chair** (a manager AI you pick) splits it into tasks, hands each one to the seat that fits it best and has room left in its usage, then checks the work before it reaches you. Every finished task comes back as a pull request you merge, from your desk or from the GitHub app on your phone.

It runs on your own computer, with your own logins. Nothing is hosted.

![The table screen: tasks on the left, the workflow and chat in the middle, seats and usage on the right](docs/screenshot.png)

*(No screenshot yet? Run `npm.cmd start -- --demo` and take one: see [Demo mode](#demo-mode).)*

## What you get

- **One screen.** Tasks on the left, the live workflow in the middle with the chat bar under it, seats and usage on the right.
- **A Chair that plans and checks.** Give it a goal and it proposes tasks for you to approve. When a seat finishes, the Chair reviews the change (plus your project's own test command) and sends it back with feedback until it passes, or until you step in.
- **Spends as little usage as it can.** Each task gets the cheapest seat, model and effort level that should still pass the Chair's check, based on the kind of task, how hard it is, each seat's usage right now and how past runs went. After a failed check it steps up the effort, then the model. You can see and pin the model and effort for every seat, for the Chair and for each task.
- **Learns what works.** Every checked run is recorded (seat, model, effort, kind of task, result, tokens). The router uses it from the next task on, and you can download it as JSON Lines to keep or to train your own routing model: see [docs/ROUTING-DATA.md](docs/ROUTING-DATA.md).
- **Shared notes.** Every seat reads the team's notes before it starts and adds to them after, so each one knows what the others did.
- **Usage meters and alerts.** See how much of each AI's 5-hour and weekly limit is used. Get a heads-up at 75% and 90%, and choose what happens to a seat's tasks when it runs out: wait, move to another seat, or ask you.
- **Phone notifications** through the free ntfy app: a task is ready to merge, needs you, failed, or a seat is running low.
- **GitHub Issues sync.** Label an issue `roundtable` and it becomes a task. The issue is updated and closed as the task moves.
- **Sleep and restarts are safe.** Each task's work is kept in its own folder. If Roundtable or the computer stops mid-task, the run is picked back up where it left off.

## Install (about 5 minutes, Windows)

Commands are for **PowerShell**. Use `npm.cmd` rather than `npm`, because PowerShell blocks the `npm.ps1` shim on many machines.

1. **Install the basics** if you don't have them:
   - [Node.js](https://nodejs.org) 22 or newer
   - [Git](https://git-scm.com/download/win)
   - Optional: the [GitHub CLI](https://cli.github.com) (`gh`), then run `gh auth login` once. Without it Roundtable works on a local folder and skips pull requests and issues.
2. **Install at least one AI seat** and sign in to it once, the normal way:
   - Claude Code: install it, then run `claude.cmd` once and sign in.
   - Antigravity CLI: install it, then run `agy.exe` once and sign in.
   - Codex CLI: install it, then run `codex.cmd login`.
3. **Get Roundtable and start it:**

   ```powershell
   git clone https://github.com/Samit952/Roundtable.git
   cd Roundtable
   npm.cmd install
   npm.cmd start
   ```

   Your browser opens on Roundtable. If it doesn't, open the link the terminal prints. It holds this session's key, so don't share it.
4. **Connect a table.** Pick a project folder (it must be a git repo) or paste a GitHub address to clone it. Roundtable checks which AIs it can find, then you pick the Chair and set each seat's role. Press **Open the table**.
5. **Run your first task.** A 30-second tour shows you around the first time. Then type something into the chat bar, like "Add a contact page with an email link", and approve the Chair's plan. You'll see the seats work live, and each finished task lands in Review with its pull request.

Roundtable keeps its database, logs and the AIs' working copies in `%LOCALAPPDATA%\Roundtable`, never inside your project folder. Stop it with Ctrl+C, and run `npm.cmd start` again next time.

## The seats

| Seat | What Roundtable starts | Good at (default role) |
|---|---|---|
| **Claude Code** | The installed `claude` program, headless (`claude -p`), with your own login | Website and app code. A recommended Chair. |
| **Antigravity CLI** | The installed `agy` program, headless (`agy -p`), with your own Google AI plan | Pages, writing, research, media scripts |
| **Codex CLI** | The installed `codex` program (`codex exec --json`), with your ChatGPT plan or API key | Second coder: tests, fixes, small features. A recommended Chair. |

You can turn any seat off and change any role per table. The Chair can be Claude Code or the Codex CLI, and both are recommended. The Antigravity CLI works as a seat but can't be the Chair.

## Safety

These rules are built in:

1. **Local only.** The server listens on `127.0.0.1`, checks the `Host` header and needs a random session key, so other websites and other computers can't reach it.
2. **Your logins stay yours.** Roundtable never reads, copies, logs or sends any AI login token. It only starts the official `claude`, `agy` and `codex` programs, unmodified.
3. **Your main branch is never touched.** Seats work on `rt/...` branches. Roundtable merges a pull request only if you turn on Auto-merge for that table (off by default), and only after a final recheck.
4. **Separate working copies.** Each AI works in its own git worktree under `%LOCALAPPDATA%\Roundtable`, never in your own folder.
5. **Limited permissions.** Claude Code and the Antigravity CLI can edit files in their working copy and run only git, npm, node and your check command. The Codex CLI runs in its own sandbox, limited to its working copy with no network.
6. **No secrets in prompts.** `.env` files and anything that looks like a key are kept out of prompts and notes.
7. **One account per AI.** Roundtable never switches between accounts to stretch usage limits.

## Demo mode

Want to look around, or take screenshots and record a video, without spending any AI usage?

```powershell
npm.cmd start -- --demo
```

This opens a made-up table, "AI-News-Website", on port 4546 with a **Demo** badge in the top bar. It has tasks in every state, notes, usage bars and an alert. Three tasks start by themselves so you can watch the live log, and anything you ask the Chair gets a quick made-up plan. Nothing real runs: the seats and the Chair are small scripts, and no AI program or `gh` is started.

Demo mode keeps its own folder (`%LOCALAPPDATA%\Roundtable\demo`) and starts fresh every time, so it never touches your real tables. It can run beside a normal Roundtable.

## Settings worth knowing

Open them with the gear in the top bar.

- **Models and usage:** how the router trades usage against quality (Save usage, Balanced, Best quality), each seat's model and effort (Auto lets Roundtable pick per task), the Chair's models and effort for planning and checking, what has worked so far, and the routing data download.
- **Usage:** alert levels, what happens when a seat runs out, and an optional usage bridge that shows Claude Code's usage between runs.
- **Phone notifications:** scan the QR code with the ntfy app and pick which events you want.
- **GitHub Issues:** turn sync on per table. Add the label `seat:claude`, `seat:agy` or `seat:codex` to an issue to pick its seat.
- **Sleep and wake:** "Keep awake while working" keeps the computer awake while seats work. To keep working with the lid closed, set **Control Panel > Power Options > Choose what closing the lid does > Plugged in** to **Do nothing**.

Shortcuts: **N** new task, **/** chat, **?** help (where you can also take the tour again).

## FAQ

**Does it cost anything?**
Roundtable is free. Each AI uses your own plan (Claude Pro or Max, Google AI Pro, ChatGPT) the same way it would if you ran it yourself.

**Is this allowed by the AI companies?**
Roundtable only starts each official program in its documented headless mode on your own computer, with your own single login. Antigravity's FAQ allows calling its CLI from another tool this way. Roundtable never touches the programs' login files.

**Do I need all three AIs?**
No. One seat is enough to start. Seats that aren't installed show as missing and are skipped.

**Do I need GitHub?**
No. With a local folder, finished work waits in Review on its own branch. With GitHub and `gh`, each task gets a pull request, and you can sync issues.

**My laptop went to sleep in the middle of a task. What now?**
Nothing. When it wakes, a run that went quiet is stopped and started again from where it was, using the work already in its folder. The same happens if Roundtable itself was closed.

**Does it work on Mac or Linux?**
It's built and tested for Windows first. The code is cross-platform and much of it works elsewhere, but Mac and Linux aren't supported yet.

**Where does my data go?**
It stays in `%LOCALAPPDATA%\Roundtable` on your computer. The only things that leave it are what the AI programs themselves send, your pushes to GitHub, and phone notifications if you turn them on.

## For developers

```powershell
npm.cmd install
npm.cmd run dev      # server and web with hot reload
npm.cmd run check    # typecheck, lint and tests
npm.cmd run build
```

The full design and build plan is in [PLAN.md](PLAN.md), and notes for AI assistants working on the code are in [CLAUDE.md](CLAUDE.md).
