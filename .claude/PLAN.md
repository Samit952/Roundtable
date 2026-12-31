# Roundtable: the plan

> One table, many AIs. Give each AI a seat and a job, hand out tasks from one screen, and merge their pull requests from your phone.

This file is the full spec and the step-by-step build guide. Claude Code builds Roundtable from it, one step at a time (see [Part B](#part-b-step-by-step-build-guide)).

- Owner: Samit (`Samit952/Roundtable`, public, MIT license)
- Platform for v1: Windows 10/11, runs on `localhost`
- Language: TypeScript everywhere
- Written: 2026-12-09

---

## Part A: What we are building

### A1. The idea in one paragraph

People who use several AI tools jump between apps all day: Claude Code for code, Antigravity for videos and research, Codex (ChatGPT) for odd jobs. Roundtable is a local web app that sits on top of one project folder or GitHub repo. Each AI gets a **seat** with a **role**. You hand out tasks from one screen, or let the **Chair** (a manager AI you choose) split a goal into tasks and assign them by role and by how much usage each AI has left. Every seat is an official command-line AI that runs on its own: it does the work in its own copy of the repo, and Roundtable opens the pull request. (Chat-app handoffs were tried in Step 7 and removed on 2026-12-12: carrying work back and forth was the part people didn't want.) Every AI reads the same shared notes, so they know what the others did. You get phone notifications for finished work and usage warnings, and you merge, or turn on auto-merge per table.

### A2. Goals for v1

1. Works for Samit's real setup on day one, but nothing in it is Samit-only, so anyone can install it.
2. One screen: tasks on the left, the workflow in the middle with a chat bar under it, usage and status on the right.
3. Runs Claude Code, the Antigravity CLI and the Codex CLI on their own. (The Gemini app, ChatGPT and Antigravity app seats were removed on 2026-12-12; see A5.)
4. The Chair plans, assigns, and **checks the work in a loop** until the Chair (or you) is satisfied.
5. Usage meters and alerts (for example "Claude weekly limit at 75%").
6. Nothing is lost when the laptop sleeps, the lid closes, or the app restarts. Work resumes.
7. Local task list, plus sync to GitHub Issues when a repo is connected.
8. Phone push notifications. Merge from the GitHub mobile app.

### A3. Not in v1 (on purpose)

- A hosted website. Every AI runs on the user's own computer with the user's own logins, so Roundtable is local.
- Using the Roundtable screen from a phone (later, through Tailscale). Phone pushes work in v1 without it.
- A plugin/adapter system for any AI. v1 hard-codes the seats below, written cleanly enough that more can be added later.
- Mac, Linux (later).
- Auto-merging by default. Roundtable merges only when the table's **Auto-merge** setting is on (off by default), and only after the final recheck in A12.

### A4. Words we use

| Word | Meaning |
|---|---|
| **Table** | One connected project (a folder that is a git repo, optionally linked to GitHub). |
| **Seat** | One AI at the table, with a role. Example: Claude Code, role "website". |
| **Chair** | The seat that plans and checks work. The user picks it (default: Claude Code). |
| **Task** | One piece of work for one seat, with acceptance criteria. |
| **Run** | One attempt by a seat at a task. A task can have several runs (retries, fixes after review). |
| **Notes** | The shared team notes every seat reads before working and adds to after. |
| **Check** | The Chair's review of a run, plus the project's own test command. Pass, or fail with feedback. |

### A5. The seats in v1, and how Roundtable reaches each one

| Seat | How Roundtable uses it | Mode | Default role |
|---|---|---|---|
| **Claude Code** | Starts the installed `claude` command in headless mode (`claude -p`) with the user's own login | Automatic | Website and app code; recommended Chair |
| **Antigravity CLI** | Starts the installed `agy` command in headless mode (`agy -p`) with the user's own login | Automatic | Videos, media scripts, Gemini-model work |
| **Codex CLI** | Starts the installed `codex` command non-interactively (`codex exec --json`) with the user's own login (a ChatGPT plan or an API key) | Automatic | Second coder: fixes, tests, small features; recommended Chair |

**Seats changed on 2026-12-12 (Samit's call).** The Antigravity app, Gemini app and ChatGPT seats are gone, and so is everything they needed (the copy-and-paste handoff, "Open in Antigravity", the commit watcher). Why:
- **Gemini app → the Antigravity CLI.** The Gemini app is a website with no API, and automating it would break Google's terms. The Antigravity CLI already runs Gemini models on the same Google AI Pro plan, so research, ideas and captions moved into its role. (A free Gemini API key was the other option: a separate, smaller quota, and on the free tier Google may use the prompts to improve its products, so it wasn't worth it.)
- **ChatGPT → the Codex CLI.** There is no "ChatGPT CLI"; OpenAI's command-line agent is Codex, and it signs in with a ChatGPT plan.
- **Antigravity app.** Not wanted; the CLI does the same work on its own.
Old runs and notes keep the retired seat's name (`RETIRED_SEAT_IDS` in `shared/types.ts`). Migration 006 moved those seats' open tasks to "Chair picks" and stopped their waiting runs.

Facts checked on 2026-12-09 (re-check before going public, these change):

- **Gemini CLI is not used.** Its README says free personal use and Google AI Pro/Ultra moved to the Antigravity CLI on 2026-06-18. With Google AI Pro, the Antigravity CLI (`agy`) is the way in.
- **Antigravity allows this.** The official FAQ (antigravity.google/docs/faq) says running the unmodified Antigravity CLI in headless mode (`agy -p`) is permitted, including calling it from another harness. It forbids using Antigravity credentials or OAuth tokens inside third-party software, using it as a raw model proxy, and sharing or pooling one subscription between people. **So Roundtable only ever starts the official `agy` program. It never reads, copies or stores any token.** The same rule applies to `claude`.
- **Claude Code** reports exact usage (`rate_limits.five_hour` and `rate_limits.seven_day`, each with `used_percentage` and `resets_at`) to status-line scripts for Pro/Max subscribers. **Headless `stream-json` includes it too** (seen in Step 4, Claude Code 2.1.341): a `rate_limit_event` line with `rate_limit_info.unifiedWindows.five_hour` and `.seven_day`, each with `utilization` (0 to 1), `resetsAt` (unix seconds) and `status`. Roundtable saves these as `rate_limit` run events for Step 10.
- **Claude Code headless details** (Step 4, 2.1.341): the first `stream-json` line is `system/init` with `session_id`; the last is `result` with `subtype`, `is_error`, `result` (the final text), `num_turns`, `duration_ms` and `permission_denials`. With stdin left open, `claude -p` waits 3 s for input, so Roundtable closes it. `--allowedTools` takes a list, so the prompt must come before it (Roundtable puts it right after `-p`). When something Claude left running ends after its answer, it takes one more turn and prints one more `result`; Roundtable joins the texts and takes success or failure from the last. Claude Code asks before it writes its protected paths (`.husky`, `.vscode`, `.npmrc`, `.mcp.json` and others, code.claude.com/docs/en/permission-modes) whatever the allow list says, so in `-p` mode it is refused: when the check misses such a file, the task stops in Needs you.
- **Claude Code as the Chair** (Step 5, 2.1.345): `claude -p "<fixed line>" --model haiku --output-format stream-json --verbose --tools "" --no-session-persistence --strict-mcp-config --setting-sources "" --disable-slash-commands`, with the whole request on stdin. `-p` reads stdin as context before the prompt argument. The stream's last `result` line holds the answer; Roundtable reads only its `result`, `is_error` and `subtype`, and the `rate_limit_event` line for the meter (since 2026-12-29; `--output-format json` has no usage line). The result line also has fields such as `credential_expires_at`, which are never stored or logged. No tools, no MCP servers, no settings files and no slash commands cut a planning call from about 82K tokens of context to under 1K (measured: $0.016 down to $0.0001 per call on Haiku). A real Haiku plan for the Step 5 goal took about 5 s.
- **The check loop's GitHub calls** (Step 9, gh 2.106.1): the branch is pushed with plain git and an explicit refspec (`git push origin <commit>:refs/heads/rt/<n>-<slug>`, the commit that was just looked through, without tags or submodules; only `rt/` names pass a check first). The PR is opened with `gh api -X POST repos/<owner>/<repo>/pulls --input <file>`: the title and body go in a JSON file in `.roundtable/`, never on a command line. An open PR for the branch is found first (`gh api "repos/<o>/<r>/pulls?state=open&head=<owner>:<branch>"`) and reused, so a later round just adds commits. Merged is read from `gh api repos/<o>/<r>/pulls/<n>` (`merged`, `merged_at`, `state`). **Requesting the user's review doesn't work:** the PR is opened with the user's own `gh` login, so the user is its author, and GitHub refuses a review request from a PR's author. Roundtable still tries, logs the refusal in plain words, and carries on.
- **Antigravity CLI headless flags** (from antigravity.google/docs/cli/headless): `-p`/`--print`, `--output-format text|json|stream-json`, `--continue`, `--conversation <id>`, `--model <slug>` (list with `agy models`), `--json-schema`, `--print-timeout`, `--sandbox`, `--mode accept-edits|auto|plan`, `--settings <json or file>`, `permissions.allow` in `settings.json`, and `--dangerously-skip-permissions` (we do not use it by default). It needs one interactive `agy` sign-in first.
- **Antigravity CLI as a seat** (Step 6, agy 1.5.28): `agy.exe` is a real program (`%LOCALAPPDATA%\agy\bin\agy.exe`, found with `where.exe`), so it is spawned directly, no `cmd.exe`. The command line is fixed flags only: `agy -p "<fixed line>" --output-format stream-json --mode accept-edits --settings .roundtable/agy-settings.json`, run in the worktree with stdin closed. `--settings` takes a file of `settings.json` keys for that session only (nothing is saved, the user's own `~/.gemini/antigravity-cli/settings.json` is not touched), so the scoped permissions live in `.roundtable/agy-settings.json` in the worktree (kept out of git like the other `.roundtable` files). The stream is one JSON object per line: `init` (with `conversation_id`), `step_update` (`step_type` `agent_response` with `text_delta` pieces, `tool` with `tool_name` and `tool_info {parameters, output, error}`, plus `user_input` and `checkpoint`, each `ACTIVE`, then `DONE`, or `ERROR` when a tool was denied or failed), and a last `result` (`status` `SUCCESS` or `ERROR`, `response`, `error`, `usage`, and `denied_actions`). Workspace file edits are allowed in `accept-edits`; terminal commands need an `allow` rule. On Windows a command rule must match the whole line, so each rule is a regex. agy checks the whole line, not each command in a chain (Claude Code does), so a loose rule like `git( .*)?` would also allow `git status; anything`: seen in a real run. The rules therefore end in a tail that leaves out `; & | < > $`, backticks, parentheses, braces and line breaks, e.g. `command(regex:git( [^;&|<>`$(){}\r\n]*)?)`, the same for `npm`, `npm.cmd`, `node` and the table's check command. `git push` (also `git -C . push`) and `sudo` are denied. Checked for real: `git status --short` ran, `git status; echo x` was denied. **A command that needs a permission headless mode can't ask for is soft-denied: the run still ends `SUCCESS`, exit code 0, with `denied_actions` in the result and a `jetski: no output produced ...` notice on stderr.** Roundtable logs the denied tool names, like it does for Claude. Resume uses `--conversation <id>` with the saved `conversation_id`.

- **Codex CLI as a seat** (2026-12-12, from developers.openai.com/codex/noninteractive; not yet run on Samit's PC): `codex exec --json --sandbox workspace-write "<fixed line>"`, run in the worktree with stdin closed. `workspace-write` lets it edit and run commands inside the worktree only, with no network; `codex exec` never stops to ask, so anything blocked just fails. Resume: `codex exec --json --sandbox workspace-write resume <thread_id> "<fixed line>"` (flags before `resume`). The `--json` stream: `thread.started` (`thread_id`), `turn.started`, `item.started`/`item.completed` (`agent_message` text, `command_execution` with `command`, `aggregated_output`, `exit_code`, `file_change` with `changes`), `turn.completed` (token usage), `turn.failed`, `error`. Sign-in check: `codex login status` exit code only. Roundtable never touches `~/.codex/auth.json` (A14 rule 2). OpenAI allows a ChatGPT-plan login for a person's own automation on their own machine; the docs warn against it for public CI.

- **Models and effort per CLI** (checked 2026-12-13, see `SOURCES` in `shared/models.ts`; these change, so re-check before going public). Roundtable passes a model and effort only from its own catalog (`shared/models.ts`), never free text from a plan.
  - **Claude Code** (code.claude.com/docs/en/model-config): `--model haiku|sonnet|opus|fable` (aliases follow the newest version; also `default`, `best`, `opusplan`, `sonnet[1m]`, `opus[1m]`), and `--effort low|medium|high|xhigh|max` (default `medium`). The `CLAUDE_CODE_EFFORT_LEVEL` environment variable overrides `--effort`, so Roundtable drops it from the child's environment whenever it passes `--effort`.
  - **Codex CLI** (learn.chatgpt.com/docs/models): `-m gpt-6-luna|gpt-6.1-terra|gpt-6.2-sol|gpt-6.3-astra` (Terra needs CLI 0.159.0 or newer) and `-c model_reasoning_effort=low|medium|high|xhigh`. `codex debug models` lists what the installed CLI knows.
  - **Antigravity CLI** (antigravity.google/docs/models, /docs/cli/headless): one slug holds model and effort, `--model gemini-4-hydrogen-low` … `-xhigh`, `gemini-4-carbon-low` … `-high`, `gemini-4-neon-low` … `-xhigh` (Neon at `high` is the default). An unknown slug is an error; `agy models` lists them. Without a model, `--effort <level>` sets the default model's effort.
  - The pickers offer only levels a seat's CLI takes, and a saved level it doesn't take becomes the nearest one (`effortSent`), which is also what the log and the routing data say.
  - If a CLI refuses the picked model or effort (an older CLI, another plan), the run is started again once with the CLI's own defaults, and the run log says so (`modelRefused` in `server/routing/router.ts`).
- **Codex CLI as the Chair** (2026-12-13, from the same docs; not yet run on Samit's PC): `codex exec --json --sandbox read-only --skip-git-repo-check --ephemeral -m <model> -c model_reasoning_effort=<effort> -`, in Roundtable's own `<data>\chair\<table-id>` folder, with the whole request on stdin (`-` reads the prompt from stdin) and the answer read from the last `agent_message`. A refused model or effort gets one more call with Codex's defaults. `read-only` means it can read files there but not change anything; Claude Code's Chair has no tools at all. Defaults: GPT-6.1 Terra to plan, GPT-6.2 Sol to check (`CHAIR_DEFAULTS`).

### A6. The screen

Roundtable opens at `http://localhost:4545` (port configurable).

```
┌───────────────────────────────────────────────────────────────────────────────┐
│  ◯ Roundtable   Table: AI-News-Website ▾   main · 2 PRs open      ⚙  ●live     │
├───────────────┬───────────────────────────────────────────┬───────────────────┤
│ TASKS         │  WORKFLOW                                 │ SEATS & USAGE     │
│ [+ New task]  │                                           │ Claude Code  Chair│
│               │   (Goal) ──► [Task 12 · Claude] ──► (PR)  │ 5-hour ███░░ 58%  │
│ ● Working (2) │        └──► [Task 13 · agy]  ──► check   │ weekly ██░░░ 41%  │
│ ◐ Checking(1) │        └──► [Task 14 · Gemini app] ✋     │ Antigravity CLI   │
│ ✋ Needs you(1)│                                           │ today 34 runs     │
│ ⇡ Review (2)  │   live log of selected task ▸             │ Gemini app  ok    │
│ ✓ Done        │                                           │ ChatGPT     off   │
│               │                                           │───────────────────│
│               │                                           │ ALERTS            │
│               │                                           │ Claude weekly 75% │
│               │ ┌───────────────────────────────────────┐ │ NOTES (shared)    │
│               │ │ Ask the Chair, or @claude @agy ...  ⏎ │ │ last 5 entries    │
│               │ └───────────────────────────────────────┘ │                   │
└───────────────┴───────────────────────────────────────────┴───────────────────┘
```

**Left: Tasks.** Grouped by state (Working, Checking, Needs you, Review, Waiting for limit, To do, Done). Each card shows the title, the seat badge (colored), the state, and the PR link when there is one. "+ New task" opens one big box, "What do you want done?", with an Add button (Enter adds, Shift+Enter makes a new line). Title, details, seat and done-when sit under a collapsed "More options". With details of your own, the request goes above them. Left empty, the title becomes the first ~8 words, the seat is "Let the Chair pick", and the card gets a small "Chair will fill in the details" tag. **Later (Step 5) the Chair turns each of these one-line tasks into a full title, details, seat and done-when list, shown for approval before anything runs.**

**Middle: Workflow.** A live graph (React Flow). A goal node fans out to task nodes. Edges show order ("13 waits for 12"). Each task node shows its seat, a live status color, and its round number in the check loop ("round 2 of 3"). The boxes take as many rows as the window needs to stay readable; the All tasks map leaves out finished tasks nothing waits for, but for the last six. Clicking a node opens the task drawer (full log, diff summary, check results, buttons). Under the graph sits a collapsible live log of the selected task.

**Middle bottom: Chat bar.** Talk to the Chair by default ("Add an Instagram link to the footer and make tonight's reel"). The Chair answers with a plan of tasks to approve. Start a message with `@claude`, `@agy`, `@gemini` or `@chatgpt` to send it straight to one seat as a quick task with no planning. Replies and plans show above the bar as a thread. Until the Chair existed (Steps 3 and 4), the bar made one-line tasks. Since Step 5: Enter sends the message to the Chair, which plans in the background ("Planning" in the thread, with Cancel) and answers with a summary and a plan shown in the graph. `@seat …` makes a quick task for that seat with no planning; it is queued, so it starts as soon as the seat is free. The thread keeps the latest 60 messages, and has the "Plans with" model picker (Haiku, Sonnet, Opus).

**Right: Seats & usage.** One card per seat: its name (the role line under it was removed on 2026-12-12; roles still live in the table's settings and go to the Chair), usage meters where the seat reports them (A10), runs today, and what it's busy with. Below: alerts, then the latest shared notes.

**Welcome page (first run).** Big, friendly, one job: connect a table. Two buttons: "Choose a folder" and "Paste a GitHub repo link" (Roundtable clones it). Then a checklist that turns green item by item: git found, GitHub CLI signed in (optional), `claude` found and signed in, `agy` found and signed in, Antigravity app found (optional). Each missing item has a one-line fix and a "check again" button. Then "Pick your Chair" and "Set roles" (pre-filled), then "Open the table".

**Settings.** Seats and roles, Chair and Checker, check command, alert thresholds, limit fallback rule, notifications (ntfy topic + "send test"), keep-awake, GitHub Issues sync on/off, permissions per seat.

**Text you haven't sent yet** (feedback, chat, notes, New task, task and plan edits, settings) stays in the page's memory, one entry per box (`web/src/lib/drafts.ts`), after a look at another task or tab, a closed panel or a narrower window. It goes once the server took it, or with Cancel, Undo or "Throw away". A refused send keeps the words and says why. Saving a task sends only what you changed, so changes made elsewhere meanwhile stay.

**Look and feel.** Calm, dark by default with a light theme, one accent color per seat, readable at a glance from across the desk. It should look like a tool people want to open, not a dev dashboard. Use the Hallmark design skill for every UI step (see CLAUDE.md). Respect reduced motion.

### A7. A task's life

```mermaid
stateDiagram-v2
  [*] --> ToDo
  ToDo --> Working: seat free and has usage
  ToDo --> WaitingForLimit: seat out of usage
  WaitingForLimit --> ToDo: limit resets / moved to another seat
  Checking --> WaitingForLimit: next round, seat out of usage
  NeedsYou --> WaitingForLimit: your feedback, seat out of usage
  Review --> WaitingForLimit: feedback or a conflict, seat out of usage
  Working --> Checking: run finished
  Checking --> Working: check failed (feedback sent, same session resumed)
  Checking --> NeedsYou: max rounds hit, or Checker = you
  Checking --> Review: check passed, PR opened
  NeedsYou --> Working: you send feedback
  NeedsYou --> Review: you approve
  NeedsYou --> Done: PR merged, or you mark it done
  Review --> Done: PR merged (seen on GitHub)
  Review --> Working: changes requested
  Review --> NeedsYou: check command fails with the latest base
  Working --> Failed: crash / error after retries
  Failed --> ToDo: retry
  Failed --> Done: PR merged, or you mark it done
```

**Queued tasks** (Step 5): tasks from an approved plan (goal or fill) and `@seat …` quick tasks are queued. A queued task in To do starts by itself once every task it waits for is **Done** (until Step 9 that means moved to Done by hand) and its seat is free. Free means the seat has no run going at that table, so each seat works through one queued task per table at a time. Tasks made by hand are never queued; they start only with Start. Starting clears the queue mark, so a task that fails and goes back to To do doesn't restart by itself. Since Step 7 every seat can take a queued task: a handoff or Antigravity app task moves to Working, "waiting for you", and that seat counts as busy until the answer is pasted or the work is finished.

**Handoff and hands-on seats (Step 7, removed 2026-12-12).** See A5. Every seat now runs on its own.

Automatic seats (Claude Code from Step 4, the Antigravity CLI from Step 6; both run the same way): **only the runner moves a task into Working**; there is no hand move into Working, and none into Review: only a pass or Approve gets there, because they push the branch and open the pull request. **Start** (on the task card for To do tasks, and in the drawer) moves a task to Working and starts a run, from any state with a Working arrow (To do, Checking, Needs you, Review) and from Failed (through To do). A task with no seat yet starts with the automatic seat you pick (Claude Code or the Antigravity CLI). A finished run goes to **Checking** and the check loop (A8, Step 9) takes it from there; a failed one goes to Failed, with the reason saved on the run and shown in the drawer. **Stop** kills the run's process tree and moves the task to Failed (the run is marked stopped). Starting again reuses the same worktree and branch. While a run is going, the task can't be moved by hand or deleted. Runs cut off by a Roundtable restart are marked interrupted, their tasks go to Failed, and Step 13 picks them back up on the next start (A13).

### A8. The Chair: planning and the check loop

**Planning.** When you type a goal in the chat bar, Roundtable sends the Chair a planning prompt with: the goal, the seats and their roles, each seat's usage right now, the open tasks, and the latest notes. The Chair must answer in JSON that matches a schema (Claude: `--json-schema` style via the prompt plus validation with zod; agy: `--json-schema`). The schema:

```ts
type Plan = {
  summary: string;
  tasks: Array<{
    key: string;              // "t1", "t2" for dependencies
    title: string;
    details: string;          // what to do, in plain words
    seat: "claude" | "agy" | "codex";
    why_this_seat: string;    // one line, shown on the card
    acceptance: string[];     // checkable criteria
    depends_on: string[];     // keys of tasks that must finish first
  }>;
};
```

The plan shows as a preview in the workflow graph. Nothing starts until you press **Approve** (or edit and approve). Planning uses the Chair's cheapest good model (setting; default for Claude: Haiku, for Codex: GPT-6.1 Terra), at the effort set in **Models and usage** (default: the CLI's own).

How it's built (Step 5): the request (goal, project, enabled seats with roles, modes and runs today, open tasks, latest notes, the schema as a TypeScript type) goes to `claude -p` on **stdin**, with tools turned off (see A5), in Roundtable's own folder `<data>\chair\<table-id>`, never the repo. The answer is read as JSON (a ```json fence or a line of prose around it is tolerated, code blocks inside it too, and of two answers the last one counts) and checked with zod: unique keys, `depends_on` only to keys in the plan, no loops, only seats turned on at the table. A bad answer gets **one** more call that quotes it and says what was wrong; a second bad answer, an error from Claude Code, or a timeout (3 minutes) fails the plan with that reason in the thread. Approving runs in one transaction that moves the plan from ready to approved first, so a double click or a second tab can't make the tasks twice. An edited plan is checked again on approve. Plans cut off by a restart are marked failed. The Chair is Claude Code or the Codex CLI (`CHAIR_SEAT_IDS`), and the Welcome page and table settings show both as recommended. The Antigravity CLI can't be the Chair: its headless mode takes no request on stdin, and A15 keeps task text off the command line. Migration 010 moved tables that had it back to Claude Code.

**Filling in one-line tasks** (A6): "Fill them in" in the task list, or "Ask the Chair" in the task's drawer, sends the tagged tasks to the Chair, which answers `{ summary, tasks: [{ id, title, details, seat, why_this_seat, acceptance }] }`. The draft is reviewed and edited like a plan. Approving writes it into tasks that are still tagged and in To do (others are left alone and named), clears the tag, and queues them.

**Assigning by usage.** The Chair sees every seat's usage. Rules it is told to follow, also enforced in code: don't assign to a seat above its stop threshold (default 90%), prefer the seat whose role fits, and when two fit, prefer the one with more usage left. **Built 2026-12-12:** the planning request lists each seat's role, what it is good at (`SEAT_INFO.strengths`), its 5-hour and weekly % where known and its runs today, and says: fit first (hard code to the most careful coder, research and media to Antigravity, small well-scoped code to a lighter seat), then the seat with the most room left. Seats at 90% or more, out of usage, not installed or not signed in are marked and refused in code (`assignableSeats` in `shared/usable.ts`). When no seat has room, the nearly full ones may still get work, and the Chair is told so; when all of those are out, the ones that are out.

**Cost-aware routing** (built 2026-12-13, after the first real project used far more usage than it needed and gave most tasks to Claude Code, the most expensive seat). The Chair no longer picks the seat on its own:
- The Chair labels each task with a **kind** (ui, feature, bugfix, refactor, tests, docs, research, media, config, other) and a **difficulty** (easy, medium, hard), and may suggest a seat. Its prompt says to favor no seat, itself included. Missing labels are guessed from the task's words (`server/routing/classify.ts`). You can change both in the plan review and in the task's drawer.
- The **router** (`server/routing/router.ts`) scores every enabled, installed seat × model × effort: a starting guess of the pass rate (stronger model, more effort, easier task, a seat that fits the kind), moved toward real results from `run_outcomes` (see `docs/ROUTING-DATA.md`), and a cost (the model's rough usage weight × effort, raised as the seat's own 5-hour or weekly meter fills and as its queue grows). It takes the cheapest option that clears the table's quality bar (**Save usage** 60%, **Balanced** 75%, **Best quality** 90%); the Chair's suggested seat wins only when it is within 10% of the cheapest. A seat whose role rules a task out ("never code") is named by the Chair in `not_for` and left out, unless no other seat is there. Auto effort goes up to `high`; `xhigh` and `max` are only for pins.
- Picks happen twice: when the plan is made (shown in the review, with why), and again when the task starts, with fresh usage. A seat set to a fixed model or effort, or a task pinned to one, keeps it. After a failed check, the next round steps up the effort, then the model.
- Every run records its model, effort, why it was picked, tokens, turns, time and the size of its change; every verdict (the Chair's check, your approval or feedback, a crash, a usage limit) adds a `run_outcomes` row. **Models and usage** in settings shows the pass rates and downloads the rows as JSON Lines.
- The usage weights in `shared/models.ts` are guesses (no CLI publishes them). A wrong one costs a few runs, because the pass rates come from real results.

**Manual mode.** You can skip the Chair at any time: make a task yourself and pick the seat. No AI is spent on planning.

**The check loop** (Samit's rule: keep checking until the Checker is satisfied).

1. A run finishes. Roundtable runs the table's **check command** if one is set (for AI Pulse: `npm.cmd run check`). This costs no AI usage.
2. The **Checker** reviews. Checker is a setting per table, or per task: **the Chair** (default) or **Me**.
   - Chair: gets the task, acceptance criteria, the diff (trimmed to a size limit), the check command's output, and the seat's own summary. It answers JSON: `{ pass: boolean, problems: string[], feedback_for_seat: string }`. Checking uses a stronger model than planning (setting; default for Claude: Sonnet, for Codex: GPT-6.2 Sol). Its effort is the table's setting, else `high` for a hard task.
   - Me: the task moves to **Needs you** with the diff and check output. You press Approve, or type feedback.
3. Pass: Roundtable pushes the branch and opens a PR (if GitHub is connected), requests your review, and moves the task to **Review**.
4. Fail: the feedback goes back to **the same seat, resuming the same session** (`claude --resume <session_id>`, `agy --conversation <id>`), so it doesn't start over. That's the next round.
5. After **3 failed rounds** (setting), the task moves to **Needs you** with the Chair's notes, so it never loops forever. Only rounds that failed their check since the last pass count, not the ones that waited for a file, fixed a conflict or began with your feedback.

How it's built (Step 9): the check runs in the background with its steps in the run's log. The check command goes through `cmd.exe /d /s /c` in the worktree (15-minute limit, counted while the computer is awake; `;` doesn't join commands there, so a line with one is refused). **Around the command** (`server/chair/check-runner.ts`): one check at a time per project, because tests share ports and databases; Stop works while one waits. Packages are installed first (`server/chair/install.ts`, setting `install_first`): at the top and in every subfolder with a lock file git knows, with npm, pnpm, yarn or bun by the lock file, and again only when the packages the project names have changed. After the command the folder is as the seat left it (`server/git/check-folder.ts`): changed tracked files are put back, new files that `.gitignore` doesn't skip are removed, and `.roundtable/` stands beside the folder while the command runs. When a first round fails, the command runs once on the commit the task started from (remembered per commit). If that fails too, or the packages can't be installed for a reason the task didn't cause, the task goes to Needs you with the reason and no Chair call; the reason names files your folder has and git ignores (names only, nothing is copied by itself: the check command can copy one in, and a copied secret file is taken out after). **Check again** then brings the latest base in and checks the same work with no new run. Chat-app handoffs skip the command (they change no code). The Chair gets the task, the done-when list, the command's end of output, the seat's final message, the notes you wrote for everyone (A9) and the whole branch's diff against `origin/<base>` (what the PR holds), with secret files left out, secrets hidden, and 40 KB in all: when it is longer, 8 KB per file plus what is left over, generated files (`shared/generated.ts`) last. `checks.unseen` keeps the files it didn't see in full; the log and the PR name them, and auto-merge leaves such a PR to you unless they are all generated. Same `claude -p` call as planning (no tools, stdin), with the check model (default Sonnet), one retry on a bad answer. A failed check command always fails the check. The feedback goes into TASK.md ("Feedback from the last check"), never the command line, and the seat resumes its last session; if that fails, a fresh session starts and TASK.md is written again for it. **Which notes** (`server/runs/notes.ts`): every note no finished run has had yet (the Chair's verdict, your feedback, a conflict, files it waited for), oldest first, with a line that your words win. A fresh session also gets all you asked for before. The Chair's own request holds your feedback too, above what it asked for last time. What the Chair wanted before you changed the task's text or approved the work is dropped. Handoff and Antigravity app seats can't be resumed, so a failed check sends them to Needs you. If the Chair can't answer, the task waits for you. In Needs you, **Approve** commits what you changed in the task's folder since the last check (`server/git/hand-edits.ts`), pushes and opens the PR; **feedback** (also from Review, for "changes requested") starts the next round with your words, resuming the session. Rounds past the limit that you start this way get one check each and then wait for you again. A pass with no commits beyond the base (a chat answer) goes to Review with no PR: move it to Done by hand. With no remote, nothing is pushed; without `gh`, or with a remote that isn't GitHub, the branch is pushed and the log gives a compare link. `tasks.result` keeps how it ended (a PR, a pushed branch, a branch only in the project, no changed files), so the card, the map and the list name the branch you have to merge and speak of an answer only when no files changed. A task in Checking keeps its seat busy for queued tasks, can't be started, moved or deleted, and Stop stops the check (to Failed). After the Chair's pass, Stop means nothing more goes to GitHub, and the task waits in Needs you; once the pull request is being opened, it answers that it is too late. A check cut off by a restart starts again once (A13). Every 30 seconds, and whenever the page gets focus (`POST /prs/refresh`), Roundtable looks at the PRs of tasks in Review; a merged one moves to Done at once (the page hears about it over the live events; one you pointed at another branch on GitHub waits in Review until its work is in the task's base branch, `tasks.pr_base`) and then its worktree is removed (only folders under `<data>\worktrees`). Tasks in Needs you, Failed, To do and Waiting for limit that have a PR are looked at too (by the timer every 5 minutes): merged means Done, and newer commits stay on the task's branch, which the log names. If the last round ended after the merge and left newer work, the task stays and says so, because you haven't decided about that work yet. A Working or Checking task is never marked Done by a look: when its round is pushed and the known PR turns out to be merged, a round that added nothing ends in Done, and newer work gets a new PR with the latest base merged in first (as a commit that follows both the base and the merged commit, so a squash merge doesn't conflict with its own work). A webhook can't reach a server on your own computer without a public address, so Roundtable asks GitHub instead: one or two `gh api` calls per PR in Review, far under GitHub's 5,000 an hour. Looks never overlap.


### A9. Shared notes: how the seats see each other's work

- Roundtable keeps the notes in its database. Each entry: time, seat, task, 1 to 5 lines.
- Before every run, Roundtable writes two files into the task's worktree, inside a `.roundtable/` folder: `TASK.md` (task, acceptance criteria, round number, last feedback) and `CONTEXT.md` (seat roles, the latest notes, what the other seats are working on right now, and which files they are touching).
- `.roundtable/` is added to the repo's `.git/info/exclude`, a local-only ignore list. That way it never shows up in commits and Roundtable doesn't edit the project's own `.gitignore`.
- Every prompt asks the seat to end with a short block: `## For the team` (what changed, anything others must know). Roundtable saves that block as a note. If a run that finished left no such block, Roundtable writes a short note itself from what it changed (title, branch, files), so the others still hear about it (Step 8).
- CONTEXT.md is a snapshot, taken when a run starts (or when a handoff prompt is opened). For each other task in Working it names the files that task's branch is changing: committed since its first run began, plus anything uncommitted, read with `git --no-optional-locks` so it never takes the index lock in a busy worktree. Chat-app handoffs edit nothing, so no files are listed for them. Up to 10 files per task, then "and N more".
- You can add your own notes from the right panel (secrets are hidden before saving, since notes go into every prompt), and remove any note so the seats stop reading it. **Yours stay**: every seat, the planning Chair and the Chair's check get all the notes you wrote, whole, until you remove them (20,000 characters per table; past that a new one is refused, never dropped silently), plus the seats' ten newest (not for the check). The check fails work that breaks one of yours, unless the task's own text asks for it.
- Optional (button in Settings): write an `AGENTS.md` with the seat roles into the repo, so even AIs used outside Roundtable know the lanes. This one does get committed, because it's useful in the repo. **Built in Step 8** as "Write AGENTS.md" under the notes on the right panel (there is no Settings page yet; it moves there when one exists). It writes into the table's own folder only on that click, and **the user commits it**: Roundtable never commits or pushes it. Only the part between `<!-- roundtable:start -->` and `<!-- roundtable:end -->` is Roundtable's; the rest of an existing AGENTS.md is kept, and so are its line endings. Worktrees branch from `origin/<base>`, so seats see it once it is pushed.

### A10. Usage meters and alerts

| Seat | What the meter shows | Where the number comes from |
|---|---|---|
| Claude Code | 5-hour % and weekly %, with reset times | Claude Code's own `rate_limits` data (see Step 10 for how to read it). Backup: limit-reached messages in run output, which include the reset time. A line that says `allowed` with `isUsingOverage` means paid extra usage is on: 100% then doesn't count as out. |
| Antigravity CLI | 5-hour % and weekly %, the fullest of each among the model groups that name a model Roundtable uses (all groups when none does) | `agy usage --json` (no AI usage, about 2 s), read at start and at most every 5 minutes while the page asks (Part D Q2). |
| Codex CLI | 5-hour and weekly bars from its last run, plus runs today | `codex exec --json` prints no limits, but Codex writes a `token_count` line with `rate_limits` (`primary`/`secondary`: `used_percent`, `window_minutes`, `resets_at` in unix seconds) into each session file, `%USERPROFILE%\.codex\sessions\YYYY\MM\DD\rollout-<time>-<thread id>.jsonl` (or `CODEX_HOME`). Roundtable reads only its own runs' files (by thread id), only their last 512 KB, and only those lines; never `auth.json`. An API-key login has no plan limits, so it shows runs today only. A limit error also shows in the run's log. |

**Built (Step 10, 2026-12-12):** the meters (Claude from the newest `rate_limit` run event, or from the opt-in status-line bridge when its reading is newer; a window whose reset time passed shows 0%), `GET /usage` with `seats`, `out`, `stopAt` and `alertLevels`, and the Chair seeing every seat's numbers and refusing seats at the stop level or marked out (A8). Alerts per seat (levels editable in Settings, default 75 and 90, once per level per window, a higher level replaces a lower one, and one goes away when its number drops; "out of usage" is one alert for as long as the seat is out), shown as a banner at the top of the right panel with a dismiss button; Step 11 sends them to the phone through `LimitService.onAlert`. "I hit the limit" on each seat card (back in 1 h, 5 h, tomorrow, 3 or 7 days) and "It's back", which also frees a seat whose meter says 100% until a newer reading arrives. The limit fallback: a rule per table (Ask me, Move it, Wait) and per task from the card (until the task starts). A run that fails with limit-looking text marks the seat out until the time in the message (or the reset of the window that is used up, or 1 hour when neither is known; never less than 5 minutes, and a later time you gave stays when the message names none) and applies the rule. After 3 limit stops in a row with little done in between (3 per enabled seat with Move it), the task stays in Failed and says why. Waiting tasks start by themselves when the seat comes back (checked every 30 s). The Chair's own calls count too: `chair_calls` (migration 021) keeps which AI answered and Claude Code's usage line, so the meter, the alerts and the stop level see them, and the card says "4 runs and 12 Chair calls today". Deleting a task keeps its runs' numbers for the meters and today's count (`deleted_runs`). Codex as the Chair saves no session and reports nothing, and its card says that. **Can an AI be used?** (`shared/usable.ts`) is one answer for Start, later rounds, conflict fixes, Move it, plans, the queue and the page: on at the table, installed and signed in (from the setup list's look, kept by `server/seats/setup.ts`), not out, and for new work with room left. A next round, your feedback or a conflict fix for a seat that is out waits too, keeping its round, its notes and its session. With Move it, a waiting task moves as soon as another seat can take it, one at a time per seat; the model picked for the old seat stays behind. Your pick at Start is kept while the task waits.

Design notes: limits and alert levels are per seat for the whole app (`seat_limits` table, migration 007), not per table, because a seat's usage is shared by every table. The "Stop assigning at" level is the app-wide setting `usage.stopAt`. An "Ask me" task that nobody answered still starts by itself when the seat comes back, so it never sits stuck. "Tomorrow" means 24 hours from now. The usage bridge backs up `settings.json` next to itself (`settings.json.roundtable-backup-<time>`), so a file that may hold secrets is never copied into Roundtable's folder; the new status line runs `node <script> <usage file> --pass | <previous command>`, so the user's own status line still shows; "Turn off" puts the previous `statusLine` back, character for character, and removes the backup. Only that one member of the file changes (`server/usage/json-member.ts`), its other options (`padding`, `refreshInterval`) stay, a linked settings file stays a link, and each start writes the line again when the node program moved. An idle Claude Code window sends its old numbers again, so the script skips what a session sent before and a first, lower number for the same limit.

**Alerts.** Thresholds per seat, default **75% and 90%** (editable, add or remove levels). Each level fires once per window (once per 5-hour window, once per week), as a banner on the right panel and a phone push. "Stop assigning at" is a separate threshold (default 90%).

**Limit fallback (both options built in).** When a task's seat is out of usage, Roundtable follows the table's rule. The user can also override it per task from the card:
1. **Move it**: hand the task to another seat that fits (the Chair picks, or the next seat in a list you set).
2. **Wait**: hold the task in "Waiting for limit" and start it automatically the moment the limit resets.
3. **Ask me** (default): push notification plus a card with both buttons.

**The Chair out of usage.** A plan that fails for it says when to ask again. Finished work waits in Needs you, with the check command's result, and is checked by itself once the Chair is back (`tasks.check_later`); you can Approve or send feedback before. It doesn't stay in Checking, because that would keep its seat busy. A limit the Chair itself reports marks its seat out. Needs you also has "Check again" when the Chair couldn't check.

### A11. Notifications

- **ntfy** (free app for Android and iPhone, plus ntfy.sh). Roundtable sends a POST to `https://ntfy.sh/<topic>`. The topic is generated as a long random string on first run, because anyone who knows the topic can read it. Settings shows a QR code to subscribe from the phone, and a "send test" button. Users can point it at their own ntfy server.
- Events (each can be turned on or off): PR ready for review, task needs you, handoff ready to paste, usage alert, seat out of usage, task failed, all tasks in a plan done.
- Each push links to the PR on GitHub when there is one, so tapping it opens the GitHub app, where **Merge** is one tap. Roundtable requests the user's review on every PR, so GitHub's own notification fires too.
- Opening the Roundtable screen from the phone is later (Tailscale).

**Built (Step 11, 2026-12-12):** `server/notify/` sends each push as JSON to the server's root URL (any text in the title, a `click` link to the PR, tags and priority). Off until you turn it on in Settings, which shows the QR code (made in `web/src/lib/qr.ts`, no extra package), the topic with Copy and "New topic", Send test, the events and the server. The topic is `roundtable-` plus 24 random characters. "Handoff ready to paste" is gone with the handoffs. A task push fires when a task moves into Review (PR ready, the push opens the PR; with Auto-merge on it says that Roundtable merges it, and another one comes when Roundtable leaves it to you after all), Needs you or Failed, and "all done" once every task of a plan is Done (not for a task the Chair only filled in); usage alerts and "out of usage" come from `LimitService.onAlert`. Pushes go out one at a time and never block work; the last failure shows in Settings. Tasks already in those states when Roundtable starts send nothing.

### A12. Git and GitHub

- A table must be a git repo. If the chosen folder isn't one, the welcome page offers "Make this a git repo" (only after you click: `git init`, then your files as the first commit, since tasks start from one; `server/git/first-commit.ts`). Secret files such as `.env`, tool folders such as `node_modules`, and folders with their own `.git` are left out through `.git/info/exclude`. A repo with no commits and no remote gets the same offer.
- **A moved project folder** (`server/git/moved.ts`): when the table's folder is gone, the page asks "Where is it now?". The table keeps its tasks and gets the new path, and `git worktree repair` points the tasks' folders at it. The folder must have the tasks' `rt/` branches, so a fresh clone or another project is refused. Connecting the moved folder on the welcome page finds its table the same way.
- **The base branch** is what GitHub says its default is when you connect the folder (`git ls-remote --symref origin HEAD`), else `main` or `master`, and the open branch only when there is nothing else. Table settings shows it and can change it (`tables.base_picked`); a task that already started keeps the one its branch was made from (`tasks.base_branch`), and so does its pull request. The GitHub address is read again from the folder's own git settings at the start, before every run and push, and when the folder is connected again; a base branch that was renamed on GitHub is followed, unless you picked it yourself.
- **Worktrees.** Each automatic task gets its own copy: `git worktree add <data>/worktrees/<table-id>/task-<n> -b rt/<n>-<slug>` with `--no-track` from the table's base branch (default `main`, after a `git fetch`). `<data>` is `%LOCALAPPDATA%\Roundtable`, **outside OneDrive** and outside the repo. Several AIs can work at once without touching each other's files or the user's own folder. Note: the worktree has no `node_modules`; the check command step installs the packages first (setting, A8). Submodules are fetched into it (`server/git/submodules.ts`) and moved along when a merge moves them; your own git settings aren't written. A folder git can't read stops the start with git's reason, one that wasn't copied completely is set aside as `task-<n>-incomplete` and made again, and nothing ever tells you to delete a folder with work in it. Locks a stopped git left in the task's folder are removed before a round and before a commit. Roundtable never runs `git worktree prune`: only the task's own entry is forgotten. Git commands in a task's folder get `safe.directory` for it, so a project on a drive without file owners works once you trust it.
- **Task numbers** are never used twice (`task_numbers`), also after a delete, and a task only works in a folder and branch of its own: a name that is taken gets `-2`.
- **Commits.** The seat may commit. When it worked on another branch, or on none, its own commits are brought onto the task's branch after the run (`server/git/own-branch.ts`); your branches don't move, and commits of yours below the seat's stay out. If the two change the same lines, the task waits in Needs you. If it leaves changes uncommitted, Roundtable commits them as `rt(<seat>): <task title>`.
- **Files `.gitignore` skips** (`server/git/left-out.ts`): a file a run made that `.gitignore` skips never reaches the pull request, although the check command sees it. The log, the Chair and the next round's TASK.md name such files (not what tools make, like `node_modules` or `dist`); they are never added by force, and are copied to `<data>/kept/<table-id>/task-<n>` before the worktree goes.
- **The look before a push** (`server/git/before-push.ts`). Every push of a task's branch first goes through one place that reads every commit the remote doesn't have yet. Files named like secrets (`.env`, `*.pem`, `id_rsa`, `credentials.json` ...; not `.env.example`) and keys known by their shape in added lines stop the push, and so does a folder with its own `.git` or a changed submodule, whose files no commit of the project holds (`server/git/nested.ts`; before a check such a folder first goes back to the seat), or a file with conflict marker lines that the base branch doesn't have: the task goes to Needs you, and the card lists the file and line, never the key. Send feedback to have them taken out; when only older commits still hold one, the unpushed commits are joined into one without it. **Push it anyway** sends exactly what was listed. New `.env` and `.env.local` files are never committed by Roundtable itself. More checks go into `LOOKS`.
- **Commits made on GitHub** (`server/git/remote-branch.ts`): "Update branch", an edit or a conflict fixed on the website adds commits to the task's branch there. They are merged into the worktree before the next round, before the base is merged in, and before every push. If they change the same lines, the push stops in Needs you and your feedback gives the seat the conflict to fix. When the seat rewrote commits that were pushed already (an amend, a rebase), its version is put on top of them with a merge that keeps its files. Roundtable never force-pushes. While GitHub has no base branch yet (an empty project), nothing is pushed and the task says to push the base first.
- **Git settings** (`server/git/shared-settings.ts`): `git config` and hooks are shared by your folder and every task's copy. When an AI, an install or the check command changes one, the log says which and how to undo it; Roundtable doesn't change it back, since it could be your own change. An AI's own commits get the name Roundtable when git knows none.
- **PRs.** Through the GitHub CLI (`gh pr create`, `gh pr edit --add-reviewer`), using the user's own `gh` login. Body: task, acceptance criteria, check results, the seat's "For the team" block, and a "Made with Roundtable" line. The criteria are ticked only when the Chair passed the work; when you approved it anyway, the text names what the Chair found. Later rounds bring the title and this text up to date (`server/git/pr-text.ts`), between hidden marks: what you write around them stays, and once you change the part between them Roundtable leaves the text alone. Task text that goes to GitHub (`server/git/github-text.ts`) links nothing: `#2` is a Roundtable task there, not issue 2, and `@name` calls nobody. Code in backticks stays exact. Folders of your computer are left out of it: a file in the task's copy or the project keeps its path inside that, and your home folder is `~`.
- **A pull request that is missing** (the push went through, opening it didn't, or `gh` was signed out): the link from before is dropped, and each look (the timer every 2 minutes) searches for the branch's pull request, links one that is there, or opens it.
- **Merged?** Roundtable asks GitHub about PRs in Review every 30 seconds and when the page gets focus, and moves merged ones to Done, then removes the worktree (A8). A worktree that still holds uncommitted files is kept, and the log names them; one that a program still uses is tried again every hour. The merged branch moves out of the branch list to `refs/roundtable/done/` when the pull request holds all of it (`server/git/done-branches.ts`), and comes back when the task starts again. `tasks.pr_state` keeps what GitHub said last (open, checks running or failed, blocked, conflicts, closed, merged) for the card, the list, the map and the top bar; GitHub's checks are read for it only when GitHub says something is in the way, at most every 2 minutes. A task you moved to Done yourself is looked at every 5 minutes until its PR is merged or closed. When GitHub can't be read in three looks in a row (signed out, offline), the page says so with what to do (`tables.github_error`), until a look works again.
- **When git refuses a commit** (a hook, signing, no name and email): the work isn't checked, pushed or merged. The run keeps git's reason (`runs.commit_error`) and the task waits in Needs you. "Commit and check" commits the same work once the cause is fixed and goes on with the usual check; Approve commits first too, and a new run tries the commit before the seat starts and tells the seat what git said.
- **Auto-merge** (per table, off by default, in Table settings). The final recheck before Roundtable merges a PR by itself, decided on fresh data right before the merge (auto-merge still on, the task still in Review with the same check): the task's latest check passed (the Chair's verdict, or your Approve), the PR still points at the commit that check was made on (`checks.commit_sha`), the base branch hasn't moved since, GitHub's own checks on that commit all passed (or there are none 3 minutes after Roundtable first saw that commit, because GitHub lists them a moment after a push), and GitHub says it merges cleanly (`mergeable_state` `clean`). Pending checks wait, and so does an answer about them that didn't arrive whole; failing checks, conflicts, commits nobody checked here, a review by somebody with a say in the project that asks for changes (also without a branch rule), or branch rules (like a required review) leave it for you, said once in the log. It merges with `gh api -X PUT repos/<o>/<r>/pulls/<n>/merge -f merge_method=<method> -f sha=<checked commit>`, so GitHub refuses any other commit. The method is `squash` when the repo allows it, else a merge commit, else a rebase. When GitHub refuses for good (a rule, a merge queue) or 5 times, Roundtable says so once, sends the Needs you alert and leaves that commit to you.
  - **The base moved** (usually another task's PR): Roundtable merges it into the branch in the task's worktree, runs the check command on the two together (no AI usage), pushes, and merges that commit at a later look. If the command fails, nothing is pushed and the task goes to Needs you with the output. One PR per table goes through this at a time, at most 5 times for one check. The task is busy meanwhile; your feedback or Stop ends it and puts the worktree back.
  - **No check command**: with GitHub checks, the base is brought in and pushed, and those checks must pass on the new commit. With neither, a PR that merges cleanly is merged, and the log says that nothing tested the two together.
- **Conflict fixing** (2026-12-12, on for every table). Each look at a PR in Review (every 30 s) also reads `mergeable_state`. When it is `dirty` (conflicts, usually because another task's PR merged first) or `behind`, Roundtable fetches the base and runs `git merge --no-ff origin/<base>` in the task's worktree. No conflicts: it runs the check command on the result and pushes that merge itself (a failing command sends the task to Needs you instead). Conflicts: the merge stays in progress, the conflicted files go to the seat as check feedback, and the seat's session resumes to resolve them; the usual check then runs and pushes. Leftover changes are not committed while a conflicted file isn't settled (`server/git/conflict-files.ts`): it still has a marker line that neither side has, or it can't hold markers (a picture, a file one side deleted) and nobody decided about it. The seat is told what each side did, finds the other side's picture in `.roundtable/theirs/`, and writes its decisions in `.roundtable/DECIDED.md`. A merge that was left open goes back to the seat, or is committed when nothing in it differs. Up to 2 tries for one conflict (counted since the task's last passed check), then it is left to you. Feedback you send on a task with a PR also merges the latest base in first and adds any conflicted files to your words (it doesn't use up the 2 tries). To keep conflicts rare while seats work at the same time, CONTEXT.md lists the files of tasks in Working and of finished tasks not merged yet, and TASK.md tells seats to put new code in new files and only add small pieces to shared ones. **File waiting** (Samit's design): files another unmerged task is changing are "taken". A seat that needs one does the rest of its task and ends its reply with a `## Waiting on files` block (`- path: what I need`). Instead of a check, the task goes back to To do (not queued) with a dependency on the owners; once they are all Done (merged), Roundtable merges the base into its branch (with no remote, the local base branch), puts what it set aside (plus any conflicts) in its feedback, and queues it, so the dispatcher starts it again. The feedback says whether that work really is there, from what the merge changed; while GitHub can't be reached, the task goes on waiting. If the other work was merged while the seat was busy, the base is merged in and the next round starts at once. A task never waits on one that waits on it, also through others; files nobody else is changing are ignored. The log says which files conflicted, and once GitHub says `clean` it says so (with auto-merge on, the merge line names the state and commit).
- **GitHub Issues sync** (off until you turn it on in Settings, which shows the switch when a GitHub remote exists. It posts task text, and a repo can be public. Projects connected before 2026-12-29 keep the setting they had):
  - New task: create an issue with labels `roundtable` + `seat:<seat>`, and link it on the card.
  - Task done: close the issue with a comment linking the PR ("Done in" only when that PR was merged).
  - Import: issues you open on GitHub with the `roundtable` label (and optionally a `seat:` label) appear as tasks. So you can add tasks from the GitHub app on your phone.
  - One issue, one task: importing adds the label `roundtable:taken`, and marked issues are skipped, as are issues another table in the same database has (two copies of one project). A `seat:` label added later gives a To do task without an AI that seat and queues it (`issue_links.seat_label` keeps the last label read, so taking the AI off again holds); later changes to the text stay ignored. An issue GitHub refuses is named in the warning and the rest goes on; a deleted one counts as closed. The sync goes by what is true right before each request, so a task you delete meanwhile gets no issue and turning it off ends the pass. A project that got a new name on GitHub is still the same one (`followRenamed` in `server/git/github.ts` sends writes on to the new address); one with another project's address starts with its own issues.
  - The local database stays the source of truth. The sync is best-effort and never blocks work.
  - **Built (Step 12, 2026-12-12):** `server/git/issues.ts`, migration 008 (`issue_links`, `tasks.issue_url`, `tables.issues_error`, `tables.issues_since`). It makes the `roundtable` and `seat:` labels when missing, opens an issue for each task made after the sync started (no back-fill of older tasks, and none while the Chair still has to fill a task in), and closes it when the task is Done, then comments "Done in <PR link>". Every 3 minutes (and "Sync now" in Settings) it imports open issues labeled `roundtable`, only from people with a say in the repo (owner, member, collaborator), so a stranger on a public repo can't hand a seat work. With a `seat:` label for a seat that's on, the task is queued and starts by itself; without one it waits in To do for you. Issues Roundtable opened are never imported back (they are linked, and a hidden mark in their body names the task: its number and when it was made). Before it opens an issue it looks for that mark, so an answer that got lost doesn't make a second one. Settings says how many labeled issues were skipped because somebody outside the project wrote them, and an issue whose task you deleted stays known. Issue text goes through `gh api --input <file>`. A problem shows as a small warning on the right panel and in Settings; after a failure, task changes don't call GitHub again for 5 minutes.
- Without `gh`, everything still works locally. Branches are pushed with plain git, and the PR is a link the user opens.

### A13. Sleep, lid closed, restarts

- **Everything is saved as it happens**: SQLite in WAL mode, in `<data>\roundtable.db`. Before an update changes the database, it is copied to `roundtable-before-update.db`; a database from a newer Roundtable is refused before anything is written. Each run stores its seat, worktree, process id, session/conversation id (from the first `stream-json` event) and the full log.
- **When it can't save** (full disk, or another program holds the file): the work goes on, what has to be saved waits in order until the database takes it again (`server/db/saver.ts`), and the terminal and the page say why in one line. An error in a timer or other background work never ends the app (`server/system/stray-errors.ts`).
- **One copy per data folder.** Roundtable holds a lock on `<data>\roundtable.lock` while it runs (`server/system/data-lock.ts`; the system lets go of it after a crash), and checks its port, before it opens the database. A second copy says so and stops. The demo has its own folder, so it runs beside the real one.
- **Noticing a wake-up.** A 5-second timer checks the clock. If more than 30 seconds passed between ticks, the computer slept. On wake, and on every app start, Roundtable checks every run marked Working. If its process is gone, or its output stopped mid-way, Roundtable resumes it: `claude -p --resume <session_id>` or `agy -p --conversation <id>`, with "You were interrupted. Check the worktree and continue where you left off."
- **Keep awake while working** (setting, default on). While any run is Working, Roundtable keeps Windows from going to sleep on idle, through a small helper that calls `SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED)`. It lets go when the work is done. Closing the lid still sleeps the laptop if Windows is set to. Settings explains how to change "When I close the lid" for plugged-in use.
- Worktrees live on disk, so the code an AI already wrote is never lost, even if a run can't be resumed.
- **Built (Step 13, 2026-12-12):** `server/runs/resume.ts` (the resume rules, tested on their own), `server/system/wake.ts`, `server/system/keep-awake.ts`, migration 009 (`runs.resumed_after`). On start, an AI that still works from before is ended (`server/runs/old-programs.ts`: only one that has the saved process id, start time and prompt; when Roundtable can't tell, it doesn't pick the task up). So is an install or a check command that goes on after Roundtable was killed (`server/chair/going.ts`), before its check starts again. A run whose AI had already given its answer isn't run again: its work is committed and checked. Other runs left marked running are marked interrupted, or stopped when you had pressed Stop, and their tasks go to Failed, then each interrupted one is picked back up as a new run in the same worktree, through the usual starter (so the usage limits still apply). After a wake, a run that was going and then fails within 10 minutes is picked back up, and one that has printed nothing for 3 minutes since the wake is killed and picked back up. A pickup resumes the seat's last session when there is one (`claude --resume`, `agy --conversation`, `codex resume`), and TASK.md gets a "You were interrupted" section; a fresh one starts in the same worktree only when the session is gone (`sessionGone`): a resumed run that fails for another reason keeps it. A pickup that fails soon after the wake waits a minute and is tried once more, since the internet may come back late; closing Roundtable in that minute moves it to the next start. A plain start (Retry, or after a usage limit) of a task whose last run was cut off resumes the same way, unless the session broke off twice in a row by itself; another AI is told in TASK.md that work has begun (`goesOn`). Never picked back up: a run you stopped, a task that has moved on (Waiting for limit, To do...), a task with no worktree, or after 2 pickups in a row (a fresh start or a check round ends the streak). A check cut off by a restart starts again once (`CheckLoop.recover`, `runs.check_cut`); cut off a second time, the task waits in Needs you. Keep awake is a setting, on by default: a PowerShell helper (fixed script, `-EncodedCommand`) holds `ES_CONTINUOUS | ES_SYSTEM_REQUIRED` while any task is Working or Checking, and closing its input lets go; on a Mac, `caffeinate -i -w <pid>`. A helper that ends at once three times in a row isn't started again, and Settings says so. Settings has a "Sleep and wake" section with the lid steps.

### A14. Safety rules (non-negotiable)

1. The server listens on `127.0.0.1` only. It checks the `Host` header (blocks DNS-rebinding tricks) and requires a random session token, set as a cookie when Roundtable opens its own browser tab (`rt_token_<port>`, since browsers share cookies between ports). That stops other websites from calling it. Every API call must also come from Roundtable's own page (`Origin` and `Sec-Fetch-Site`, `pageCheck` in `server/security.ts`); a body must be JSON, and a script with the token header needs neither. `npm start` makes a fresh token every run. `npm run dev` keeps one in `%LOCALAPPDATA%\Roundtable\dev-token` and reuses it, so restarting dev doesn't sign an open tab out.
2. Roundtable never reads, copies, logs or sends any AI login token. It only starts the official `claude`, `agy` and `codex` programs, unmodified.
3. Roundtable never pushes to the base branch (only `rt/...` branches), a seat's git has no working push address and doesn't run `git stash` (`server/seats/git-env.ts`; the stash is shared with the user's own folder), and merges a PR only when the table's Auto-merge is on, after the recheck in A12. Off by default.
4. AIs work in worktrees, never in the user's own folder.
5. Permissions are scoped by default. Claude: `--permission-mode acceptEdits` plus an `--allowedTools` list (`Read(./**)` and `Edit(./**)`, so only inside the worktree; and Bash limited to git, npm, node and the check command) and a `--disallowedTools` list (`git push`, `git stash`, reading `.env` files), with `--setting-sources user`: in `-p` mode Claude Code runs a project's own hooks, `env` and `.mcp.json` servers without asking (code.claude.com/docs/en/permissions, "What runs before you trust a folder"), so only your own settings count. That skips the project's CLAUDE.md too, so TASK.md tells Claude to read it. A table can let the project's settings in ("Claude's project settings", `claude_project`, off by default); while they are off, the run's log names the files that don't count. It also starts Claude with `CLAUDE_CODE_USE_POWERSHELL_TOOL=0`: on Windows Claude Code prefers its PowerShell tool, which `Bash` rules don't cover. agy: `permissions.allow` rules. "Skip all permission prompts" is an opt-in per table, with a clear warning. These rules keep an AI on its task; they are no sandbox: npm and node run any script, and the check command runs what the AI wrote as the user. The README says so.
6. `.env*` files and anything matching secret patterns are never put into prompts or notes, and a branch that holds one is not pushed unless you say so (A12).
7. One account per person: Roundtable never switches between several accounts of the same AI to stretch limits (the Antigravity terms forbid that kind of pooling, and it's a bad look anyway).

### A15. How it's built

**Stack**
- Node.js 22.13 or newer (what the locked packages need; `scripts/check-node.mjs` says so before a build or a start), TypeScript (strict), npm.
- Server: Hono on `@hono/node-server`. Live updates to the page over Server-Sent Events. A browser has six connections for all its tabs, so at most three pages have a live line; the others look by themselves every 5 seconds and get a line when you use them (`web/src/lib/live.ts`). The page sends at most two calls that wait for GitHub at a time, and it never waits for the internet itself.
- Database: `better-sqlite3` (has prebuilt Windows binaries) with plain SQL migrations. Validation with `zod`.
- Web: Vite + React + Tailwind CSS, `@xyflow/react` for the workflow graph, TanStack Query for data.
- Child processes: Node `child_process.spawn`.
- Tests: Vitest. Lint: ESLint. One `npm run check` = typecheck + lint + test.

**Windows gotchas to handle from the start**
- `claude`, `agy`, `npm`, `gh` are often `.cmd` or `.ps1` shims. PowerShell may refuse `.ps1` (that's the "running scripts is disabled" error). Find the real path with `where.exe <name>`: the first folder on the PATH that has an `.exe` or `.cmd`, as in a terminal (in one folder the `.exe` first), and spawn `.cmd` files through `cmd.exe /d /s /c` (Node refuses to spawn `.cmd` directly without a shell since 2024).
- **Never put the task text on the command line.** Windows command lines have length and quoting limits. The prompt is always the same short line: `Read .roundtable/TASK.md and .roundtable/CONTEXT.md, then do the task.` The real content lives in those files. The Chair, which has no tools and so can't read a file, gets its whole request on stdin instead; its command line is fixed flags only (no `--json-schema` or `--system-prompt` text, which a `.cmd` shim couldn't pass).
- Paths with spaces (`OneDrive\Desktop\My Projects\...`): always quote, and test with such a path.
- Kill a run's whole process tree with `taskkill /pid <pid> /T /F`.
- What an AI or a check command leaves running (a dev server) is ended with it and at shutdown (`server/system/processes.ts`): off Windows its process group, on Linux also everything with the run's mark in its environment, on Windows what was started while it ran, has no living parent, and is its child or names the task's folder. Anything with your own terminal above it stays.
- npm 12 blocks package install scripts unless `allowScripts` in package.json allows them. `better-sqlite3` 13 ships prebuilt binaries (win32-x64 included), so its `node-gyp rebuild` fallback is denied there on purpose (no Visual Studio Build Tools needed). esbuild's postinstall is allowed.

**Folders**

```
Roundtable/
  PLAN.md  CLAUDE.md  README.md  LICENSE  package.json  tsconfig.json
  server/
    index.ts            # starts Hono, opens the browser, wake detector
    db/                 # schema.sql, migrations/, queries.ts
    seats/
      types.ts          # Seat interface
      claude.ts         # automatic seat: spawn claude -p
      claude-stream.ts  # parse its stream-json
      agy.ts            # automatic seat: spawn agy -p, write its settings file
      agy-stream.ts     # parse its stream-json (same log events as Claude's)
      codex.ts          # automatic seat: spawn codex exec
      codex-stream.ts   # parse its --json stream
    chair/              # chair.ts (plan, fill, approve), dispatcher.ts (queued tasks), runner.ts, prompts.ts, schemas.ts; check.ts in Step 9
    git/                # worktrees.ts, github.ts (gh wrapper), issues-sync.ts
    usage/              # meters.ts, alerts.ts, claude-usage.ts
    notify/ntfy.ts
    system/             # keep-awake.ts, wake-detect.ts, which.ts (find binaries)
    api/                # routes: tables, tasks, runs, chat, seats, settings, events (SSE)
  web/
    src/
      pages/Welcome.tsx  pages/Table.tsx  pages/Settings.tsx
      components/TaskList.tsx  Workflow.tsx  ChatBar.tsx  SeatPanel.tsx
                 TaskDrawer.tsx  UsageMeter.tsx  NotesFeed.tsx
  shared/types.ts       # types shared by server and web
```

**The Seat interface** (the plan; in the code each seat is a driver in `server/runs/manager.ts`: find, parser, args, spawn):

```ts
interface Seat {
  id: "claude" | "agy" | "agy-app" | "gemini-app" | "chatgpt";
  mode: "automatic";
  detect(): Promise<{ installed: boolean; signedIn: boolean | "unknown"; version?: string; fix?: string }>;
  start(run: RunContext): Promise<void>;              // automatic: spawn; handoff: build prompt
  resume(run: RunContext, message: string): Promise<void>;
  stop(run: RunContext): Promise<void>;
  usage(): Promise<UsageReading | null>;              // null = can't measure
}
```

**Database tables**: `tables` (projects), `seats` (per table: role, enabled, thresholds), `tasks`, `task_deps`, `plans` (the Chair's goal and fill plans), `chat_messages`, `runs` (pid, session_id, round, status, timestamps), `run_events` (log lines), `checks`, `notes`, `usage_readings`, `alerts_sent`, `settings`, `seat_limits` (alert levels, out until when), `issue_links`, `run_outcomes` (for the router), `task_numbers` (the highest number given out), `task_said` (what the log said last about a pull request), `chair_calls` and `deleted_runs` (for the meters, kept 30 days). `server/db/migrations/` has every column.

**API (all under `/api`, token required)**: `GET/POST /tables`, `POST /tables/:id/detect`, `GET /tasks?tableId=`, `POST /tasks` (`start: true` starts it at once), `GET/PATCH/DELETE /tasks/:id` (PATCH also moves a task, only along the A7 arrows), `POST /tasks/:id/start|stop|approve|feedback|paste-result|open-app|done|move-seat|hit-limit`, `GET /tasks/:id/handoff` (the copy-ready prompt), `GET /tasks/:id/runs` (each run with its branch, files changed, note and error), `GET /runs/:id/events?after=` (a run's log, from an event id on), `GET /notes?tableId=` (the shared notes feed, newest first: all of yours and the seats' latest 50, or every note with `all=1`), `POST /notes` (a note from the user), `DELETE /notes/:id`, `POST /tables/:id/agents-md` (write the seat roles into AGENTS.md in the table's folder), `GET /chat?tableId=` (latest messages plus open and mentioned plans), `POST /chat` (to the Chair or `@seat`), `GET /plans/:id`, `POST /plans/:id/approve` (optional edited `draft`), `POST /plans/:id/cancel`, `POST /plans/fill` (one-line tasks to fill in), `GET /seats`, `GET /usage` (what Roundtable counts itself, for now runs today per seat), `GET/PUT /settings`, `GET /events?tableId=` (SSE stream: each event names what changed, `tasks`, `table`, `run`, `notes` or `chat`, and the page refetches it).

**Start command**: `npm start` builds the web app and starts the server, which opens the browser at the right URL with the token. Later: `npx roundtable` (check the npm name before publishing; fall back to `roundtable-ai`).

---

## Part B: Step-by-step build guide

### How to work through this (and save usage)

- **One step per Claude Code session.** Start Claude Code in the Roundtable folder, paste the step's prompt, and let it finish. Commit, then `/clear` before the next step. Short sessions use far less usage than one giant one.
- Every step ends with `npm run check` passing and a commit on a branch, plus a PR you merge on GitHub (or straight to `main` while it's just you, your call).
- If a step is too big for one session, tell Claude Code "do the first half" and finish it in the next session.
- Each step has **Done when**: test those yourself before moving on.

### Step 0. Your computer (once, about 15 minutes)

In a **normal** PowerShell window (not "Run as administrator"):

1. Node.js 22.13 or newer: `node -v`. If it's missing or older, install the LTS from nodejs.org.
2. Git: `git --version` (you have it).
3. GitHub CLI: `winget install GitHub.cli`, then close and reopen PowerShell, then `gh auth login` (GitHub.com, HTTPS, log in with browser).
4. Claude Code: `claude --version` (you have it). If PowerShell says "running scripts is disabled", use `claude.cmd`. The native installer puts `claude.exe` in `~\.local\bin` and has no `claude.cmd` (seen 2026-12-14). It doesn't add that folder to the PATH, so Roundtable also looks there, and in `%LOCALAPPDATA%\agy\bin` for `agy.exe` (`server/seats/usual.ts`); Roundtable takes the first folder on the PATH that has an .exe or .cmd, as the terminal does, so it works with either. The same goes for `npm.cmd`, `gh` and `agy`.
5. Antigravity CLI: install it from antigravity.google/docs/cli (the docs give the Windows command), then run `agy` once and sign in with your Google account (the one with Google AI Pro). Then `agy models` should list models.
6. You don't need Gemini CLI. Google moved Google AI Pro to the Antigravity CLI. To remove it: `npm.cmd uninstall -g @google/gemini-cli`.
7. ntfy on your phone (App Store / Play Store). We'll subscribe to the topic in Step 11.
8. The repo can live in a OneDrive folder. That's fine because Roundtable keeps its heavy stuff (database, worktrees) in `%LOCALAPPDATA%\Roundtable`, outside OneDrive. If `npm install` ever gets slow or throws "EPERM / file locked" errors, pause OneDrive syncing while installing, or move the repo to a folder outside OneDrive, like `C:\Users\you\code\Roundtable`.

Then open Claude Code in the folder:
```
cd "C:\path\to\Roundtable"
claude
```

### Step 1. Skeleton

Prompt:
> Read PLAN.md and CLAUDE.md. Build Step 1: the project skeleton from A15. One npm package with server/, web/, shared/. TypeScript strict, Hono server on 127.0.0.1:4545 with GET /api/health, Vite + React + Tailwind web app served by the server in production and proxied in dev, better-sqlite3 database at %LOCALAPPDATA%\Roundtable\roundtable.db with a migrations runner and the tables from A15, ESLint, Vitest, and `npm run check`, `npm run dev`, `npm start`. Add the session token and Host-header check from A14 rule 1. Opening the app opens the browser with the token. Add a .gitignore for node_modules, dist, .env*, *.db. Don't build any features yet.

Done when: `npm run dev` opens a page saying "Roundtable" and `/api/health` returns ok. Calling the API without the token returns 401. `npm run check` passes.

### Step 2. Welcome page, connect a table, find the seats

Prompt:
> Build Step 2 from PLAN.md: the Welcome page (A6), connecting a table by folder path or by GitHub URL (clone into a folder the user picks), "Make this a git repo" if needed, and the setup checklist. Implement server/system/which.ts (Windows-safe binary lookup and spawning per A15 gotchas) and detect() for every seat: git, gh (and `gh auth status`), claude, agy, the Antigravity app, plus the handoff seats, which are always available. Show one-line fixes for anything missing. Save tables and seats with default roles from A5. Use the Hallmark skill for the UI.

Done when: you can connect the AI-News-Website folder and the Roundtable folder, and the checklist correctly shows what's installed. Unplugging something (rename it) makes the check go red with a fix.

### Step 3. The main screen and tasks

Prompt:
> Build Step 3 from PLAN.md: the three-column main screen from A6 (task list left, workflow area middle with the chat bar at the bottom, seats and usage right, with placeholder meters for now), task create/edit/delete, the task states from A7, the task drawer, and live updates over SSE. The workflow graph can show tasks as nodes with dependency edges using @xyflow/react. No AI runs yet. Use the Hallmark skill for the UI.

Done when: you can create, edit and move tasks, the graph updates live, and a second browser tab updates without refresh.

### Step 4. Claude Code runs a task by itself

Prompt:
> Build Step 4 from PLAN.md: worktrees (A12) and the Claude Code automatic seat (A5, A15). For a task: fetch, create the worktree and the rt/ branch in %LOCALAPPDATA%\Roundtable\worktrees, write .roundtable/TASK.md and CONTEXT.md, add .roundtable/ to .git/info/exclude, spawn claude -p with the short fixed prompt, --output-format stream-json --verbose, --permission-mode acceptEdits and the allowed tools from A14 rule 5. Stream events into run_events and the live log, save the session_id, capture the "## For the team" block as a note, and commit leftover changes. Add Stop (kill the process tree). Write tests for the stream-json parser using recorded sample output.

Done when: a small real task on a test repo ("add a line to README") runs, shows a live log, ends in a commit on an rt/ branch, and your own folder is untouched.

### Step 5. The Chair plans, and the workflow graph ✅ done

Prompt:
> Build Step 5 from PLAN.md: the Chair (A8 planning). The chat bar sends goals to the Chair seat (setting, default Claude Code, planning model default Haiku). Use the Plan schema, validate with zod, retry once on invalid JSON. Show the plan as a preview in the workflow graph with Approve / Edit / Cancel. Approving creates the tasks with dependencies, and tasks start when their dependencies are done and their seat is free. `@seat message` in the chat bar makes a direct quick task with no planning. Show the Chair's replies as a thread above the chat bar.

Done when: "Add a footer link to Instagram and draft three caption ideas" becomes a 2-task plan (Claude + Gemini app), and approving it runs the Claude task.

It also expands one-line tasks (the ones tagged "Chair will fill in the details", from New task or the chat bar, see A6): the Chair writes a full title, details, seat and done-when list for each, and shows it for approval before anything runs. Approving clears the tag.

Note: this step comes right after Step 4, so only Claude Code could run tasks then. The Chair may still plan work for the other seats; those tasks wait in To do until their seat steps (6 and 7) are built. (Step 6 added the Antigravity CLI as a worker; it still can't be the Chair.)

### Step 6. The Antigravity CLI runs a task by itself ✅ done

Prompt:
> Build Step 6 from PLAN.md: the Antigravity CLI automatic seat. Same flow as Claude (worktree, TASK.md, short prompt) using `agy -p --output-format stream-json`, scoped permissions via a settings file in the worktree (check `agy --help` and antigravity.google/docs/cli for the exact settings location and flags first), saving the conversation id for --conversation resume. Parse its stream-json into the same run_events format. Never use --dangerously-skip-permissions unless the table's opt-in is on.

Done when: the same small task works with the Antigravity CLI seat, with a live log.

Built: one run loop for both automatic seats (`server/runs/manager.ts` picks a driver per seat), `server/seats/agy.ts` and `agy-stream.ts`, a test fake that replays recorded agy output, and a checked real run (see A5). Tables have an unused `skip_permissions` opt-in column; the agy seat adds `--dangerously-skip-permissions` only when it is 1 (there is no switch for it in the page yet). Not in this step: resuming with `--conversation` (the id is saved; Step 9 uses it for check feedback) and the Antigravity CLI as Chair.

### Step 7. Handoffs and the Antigravity app ✅ done

Prompt:
> Build Step 7 from PLAN.md: handoff seats (Gemini app, ChatGPT) and the Antigravity app seat (A5). Handoff: build one copy-ready prompt (task, acceptance, CONTEXT.md content, and the contents of up to N files the task names, never .env files), a Copy button, an "Open Gemini" / "Open ChatGPT" link, and a "Paste the answer" box that saves the result as a note and as a file in .roundtable/results/. Antigravity app: create the worktree, and an "Open in Antigravity" button that opens the folder in the app (find its launcher; fall back to copying the path). Watch the rt/ branch for new commits and move the task to Checking when you click "I'm done" or when commits appear and stay quiet for 5 minutes.

Done when: a research task for the Gemini app round-trips (copy, paste back, saved), and an Antigravity app task opens the right folder.

Built: `server/runs/handoffs.ts` (one manager for the Gemini app, ChatGPT and the Antigravity app), `server/seats/handoff.ts` (the prompt), `server/seats/agyApp.ts` (launcher and the quiet rule), `server/runs/starter.ts` (sends a task to the run manager or the handoff manager by seat mode). Start on such a task makes its worktree and moves it to Working with a run that stays `running` and has no process; the drawer then shows the prompt with Copy and an "Open Gemini" / "Open ChatGPT" link plus a paste box (handoff), or "Open in Antigravity" and "I'm done" (hands-on). The pasted answer is saved (secrets hidden) to `.roundtable/results/run-<id>.md` in the task's worktree and as a note (its "## For the team" block, or its first 5 lines), and the task goes to Needs you like an automatic run. Queued tasks for these seats now start by themselves too, one per seat. Routes: `GET /tasks/:id/handoff`, `POST /tasks/:id/paste-result|open-app|done`.

### Step 8. Shared notes ✅ done

Prompt:
> Build Step 8 from PLAN.md: shared notes (A9). Notes feed on the right panel, notes added from "## For the team" blocks and pasted handoff results, manual notes, CONTEXT.md generation with the latest notes plus who is working on what and which files they are changing, and the optional "Write AGENTS.md" button.

Done when: a task by Claude, then one by agy, and agy's CONTEXT.md mentions what Claude just did.

Built: `server/runs/context.ts` builds CONTEXT.md in one place for automatic runs, the Antigravity app folder and handoff prompts (it was three copies), and adds the files each busy task is changing (see A9). A finished run with no "For the team" block now leaves a short note from its changed files, so the next seat hears about it either way. `server/api/notes.ts` holds the notes routes (`GET /notes` moved there from `runs.ts`, plus `POST /notes` and `DELETE /notes/:id`) and `POST /tables/:id/agents-md` (`server/git/agents-md.ts`). The right panel's notes (`web/src/components/NotesFeed.tsx`) show the latest 5 with "Show all", Remove on each note, "Add a note", and "Write AGENTS.md". Tested end to end with the fake seats: a Claude Code run, then an Antigravity CLI run whose CONTEXT.md quotes Claude's note.

### Step 9. The check loop ✅ done

Prompt:
> Build Step 9 from PLAN.md: the check loop (A8). Per-table check command (run `npm ci` first when needed), the Checker setting (Chair or Me, per table and per task), the Chair's check prompt and schema with a trimmed diff, resuming the same session with feedback on fail, max rounds (default 3), then Needs you. On pass: push the branch, open the PR with gh, request the user's review, move to Review. Poll open PRs and move merged ones to Done and remove their worktrees. Show "round 2 of 3" on graph nodes and the check history in the drawer.

Done when: a task with a failing check gets fixed by the seat in round 2, and a passed task opens a real PR that you merge on GitHub, after which the card goes to Done by itself.

Built: `server/chair/check.ts` (the loop: check command, the Chair's verdict, resume with feedback, max rounds, Approve, feedback, push and PR, the merged-PR poller, restart recovery), `server/chair/check-command.ts` (the command and the npm install), `server/git/github.ts` (the trimmed diff, push, PR, PR state, worktree removal), `server/db/checks.ts` and migration 005 (check model, install-first, `checks.source` and `checks.error`). The run manager hands finished runs to the loop and can resume a session (`--resume` / `--conversation`); tasks now count their round, so "round 2 of 3" shows on graph nodes and in the drawer. Routes: `GET /tasks/:id/checks`, `POST /tasks/:id/approve`, `POST /tasks/:id/feedback`, and `PATCH /tables/:id` takes `checkCommand`, `checker`, `maxRounds`, `checkModel`, `installFirst`; `PATCH /tasks/:id` takes `checker`. The page: "Checks" on the right panel (check command, checked by, rounds, check model; it moves to Settings when that page exists), and in the drawer what the last check found, Approve, feedback, the task's own Checker, and the check history with each command's output. Tested end to end with a local bare repo as origin, a fake seat, a fake Chair and a fake `gh`: round 1 fails the check command, round 2 resumes the same session and passes, the PR opens, and merging moves it to Done.

### Step 10. Usage meters, alerts, limit fallback ✅ done

Prompt:
> Build Step 10 from PLAN.md (A10). First investigate and write findings into PLAN.md "Open questions": (a) does `claude -p --output-format stream-json --verbose` include rate-limit data? If yes, read it from there. If not, add an opt-in "Usage bridge" that adds a statusLine command to ~/.claude/settings.json which saves the status JSON to %LOCALAPPDATA%\Roundtable\claude-usage.json and then runs the user's previous statusLine command, if they had one, so nothing of theirs breaks. Ask before changing the file, back it up first, and add an Undo button. (b) does agy have a usage or quota command? Then build the meters, the "I hit the limit" button with return time, alert thresholds (default 75 and 90, once per window), the stop-assigning threshold, and the limit fallback rule with Move / Wait / Ask me (A10).

Done when: the meters show real Claude numbers, a fake threshold (set to 1%) fires a banner, and a task for a seat marked "out" waits and then starts by itself when its time comes.

Built: `server/usage/limit-rules.ts` (pure rules: when a seat is out, limit text and its reset time, which seat to move to, which alerts are due), `server/usage/limits.ts` (`LimitService`: the start gate, Move/Wait/Ask, release of waiting tasks, run failures, alerts), `server/usage/claude-bridge.ts` (the opt-in status-line bridge with backup and Turn off), `server/db/limits.ts` and migration 007. Routes: `GET/PUT /usage/settings`, `GET /alerts`, `POST /alerts/:id/dismiss`, `POST /seats/:seat/limit`, `POST /tasks/:id/move-seat`, `POST /tasks/:id/wait`, `GET/POST/DELETE /usage/bridge`; `PATCH /tables/:id` takes `limitFallback`. The page: the Alerts banner and "I hit the limit" on the right panel, the "Waiting for limit" card with Move and Wait, and in Settings "When a seat runs out", the alert levels, "Stop assigning at" and the usage bridge. Not tested on Windows yet: real limit messages from the three CLIs, the bridge with a real Claude Code status line.

### Step 11. Phone notifications ✅ done

Prompt:
> Build Step 11 from PLAN.md (A11): ntfy notifications with a random topic, a QR code and "send test" in Settings, a toggle per event, a PR link in each push, and a custom server URL option.

Done when: your phone buzzes for a test push, a usage alert, and a PR ready for review. Tapping the PR push opens GitHub, and you can merge from there.

### Step 12. GitHub Issues sync ✅ done

Prompt:
> Build Step 12 from PLAN.md (A12 Issues sync): create labels if missing, open an issue for each new task, close it with a PR link when done, and import issues labeled `roundtable` (with optional `seat:` label) every few minutes. It's best-effort: failures show a small warning and never block tasks.

Done when: an issue you create on your phone with the `roundtable` and `seat:claude` labels shows up as a task and runs.

### Step 13. Sleep, wake, and restarts ✅ done

Prompt:
> Build Step 13 from PLAN.md (A13): the wake detector, resuming interrupted runs on wake and on startup (by session/conversation id, with the "you were interrupted" message), the keep-awake helper while runs are active, and Settings text about the lid setting. Add tests for the resume decision logic.

Done when: start a task, put the PC to sleep for a minute, wake it, and the task continues and finishes. Also kill the server mid-task, start it again, and the task resumes.

### Step 14. Polish and first impression ✅ done

Design target: `prototype/` is a clickable mockup of the whole screen made with Claude Duet (fake data, no server; run it with `npm.cmd run prototype`). It shows every state in A6 and A7 in dark and light. Restyle `web/` to match it, lifting its components over and wiring them to the real API in place of `prototype/src/state/store.tsx` (see "The seam" in `prototype/README.md`). Its demo data in `prototype/src/data/fixtures.ts` can seed the demo mode below.

**Restyle done early (before Steps 10-13):** `web/` now uses the prototype's layout, palette, fonts and parts, wired to the real API. Shortcuts N, / and ? and the light theme are in. Still left for this step: the first-run tour, the `--demo` mode and README. Steps 10-13 should build their UI in the new style (`web/src/components/ui.tsx`, `lib/meta.ts`): the usage alerts list goes in `RightPanel.tsx`, and new task states go in `stateMeta`. URLs: `?task=<id>` opens a task in the middle, `&tab=overview|log|changes|checks` opens its drawer, `?task=new` the new-task dialog.

Prompt:
> Build Step 14 from PLAN.md: polish pass with the Hallmark skill, matching the design in `prototype/`. Empty states that teach ("No tasks yet. Ask the Chair for something in the bar below"), a 30-second first-run tour, keyboard shortcuts (N new task, / focus chat, ? help), loading and error states, light theme, reduced motion, and a demo mode (`npm start -- --demo`) with fake seats and a fake plan for screenshots and the LinkedIn video. Write README.md: what it is, a screenshot, a 5-minute install, the seats table, safety rules, FAQ.

Done when: someone who has never seen it can install it from the README and run a first task without asking you anything.

**Built (2026-12-12):** the first-run tour (`web/src/components/Tour.tsx`: five stops, chat, workflow, tasks, seats and usage, settings; it opens once on the first table and again from the help dialog's "Take the tour"; Esc and the arrow keys work, and it respects reduced motion). Demo mode: `npm.cmd start -- --demo` (or `ROUNDTABLE_DEMO=1`) runs on port 4546 from its own folder, `%LOCALAPPDATA%\Roundtable\demo`, which is wiped and seeded on every start (`server/demo/demo.ts`): the "AI-News-Website" table with a small git repo, tasks in every state with runs, notes and usage, and three queued tasks (one per seat) that start by themselves; Codex CLI is out of usage for the first 20 minutes, so its task shows Waiting for limit until then. The seats are one node script (`server/demo/seat-script.ts`) that writes a file in the worktree and prints each program's real output format, so the live log, notes, check loop and the move to Review all run for real. The Chair is a fake that plans any goal into three tasks, fills one-line tasks and passes every check. No `claude`, `agy`, `codex` or `gh` is started, no project of yours can be connected, made or cloned there, GitHub Issues sync is off, the usage bridge is left out (it would change Claude Code's real settings file) and keep-awake does nothing. The top bar shows a Demo badge (`/api/health` says `demo: true`). README.md is written. Empty states, loading states, shortcuts, the light theme and reduced motion were already in from the restyle. The screenshot in the README (`docs/screenshot.png`) still needs taking, in demo mode.

**Fixes from the first PC test (2026-12-14):** a conflict fix that ends with markers still in a file is never checked or pushed: the run fails with an honest log line, the task goes back to Review (merge still open) and the next look at the PR sends it back for the next try, or after the last try leaves it to you (`server/runs/conflicts.ts`, `RunManager.conflictLeft`). The conflict feedback is a step list. `publishBranch` pushes with `--porcelain` and says when GitHub already had every commit, so "now has the new commits" only shows when something was pushed. Phone pushes say why (the last line of the task's log), "Ready to merge" vs "Pull request updated", nothing after a fix that pushed nothing, and a `waits` event sends Needs you for a task that waits where it is. Auto model picks stay inside the models `agy usage --json` names ("Models within this group: ...") minus any model a CLI refused (`server/routing/refused.ts`, until restart). The check prompt judges against the done-when list only, puts placeholders and extras in a new `minor` list, and from round 2 sees what it asked for last time; a fail stays a fail: when its whole feedback is that nothing needs to change, the Chair is asked once more, and a second such answer waits for you.

### Step 15. Going public

- [ ] Run Roundtable on AI Pulse for a week (website tasks to Claude, reels to Antigravity, research to the Antigravity CLI, fixes to Codex). Fix what annoys you.
- [ ] Re-check the facts in A5 (terms and flags change).
- [ ] A11: GitHub doesn't let the PR's author be asked to review it, so the phone push (Step 11) is the "your PR is ready" signal.
- [ ] Remove anything personal from the repo (paths, topics, names), and search the history for secrets.
- [ ] Make the repo public. Add topics on GitHub: `ai-agents`, `claude-code`, `antigravity`, `orchestration`, `multi-agent`.
- [ ] Record a 60-second demo (real or demo mode). Post on LinkedIn: the problem (switching between AIs), the 3-column screen, the check loop, merge from phone.

---

## Part C: Later

Ask all seats one question side by side · morning recap push ("3 PRs waiting, Claude at 40%") · warning when two seats are changing the same files · saved task templates ("make tonight's reel") · weekly team report (who did what, great for screenshots) · Roundtable screen on the phone via Tailscale · Mac support · `npx roundtable` · adapter guide so others can add their own AI.

## Part D: Open questions (fill in during the build)

1. Does Claude Code's headless `stream-json` include rate-limit data? (Step 10) **Answered in Step 4 (2026-12-09, Claude Code 2.1.341):** yes, a `rate_limit_event` line per run with five-hour and seven-day `utilization` and `resetsAt` (see A5). Step 10 can read it from run events; the status-line "Usage bridge" is only needed between runs.
2. Does `agy` have a usage/quota command, and what do its quota errors look like? (Step 10) **Partly answered 2026-12-09 (agy 1.5.27):** yes, `agy usage` (`--json` for JSON). It lists per model group a weekly and a 5-hour bucket with `remaining_fraction` and `reset_time`. Quota error text still unknown: Step 10 treats any failed run whose output mentions a usage limit, rate limit, quota, 429 or "resource exhausted" as out of usage, so check the real wording of all three CLIs on the first limit you hit. (Step 6 saw the headless permission notice, not a quota one: see A5.)
3. Exact `agy` permissions settings file location and format on Windows. (Step 6) **Answered in Step 6 (2026-12-11, agy 1.5.28):** the user's file is `~/.gemini/antigravity-cli/settings.json`, but Roundtable doesn't touch it. `agy --settings <file>` takes a per-session JSON file with the same keys, so Roundtable writes `.roundtable/agy-settings.json` in the worktree: `{ agentMode, toolPermission, permissions: { allow: [...], deny: [...] } }`. Rules look like `command(regex:git( [^;&|<>`$(){}\r\n]*)?)` (Windows needs whole-line matches, so regex rules, and the tail must exclude chaining characters or one allowed command can carry any other), `read_file(path)`, `write_file(path)`.
4. The Antigravity app's command-line launcher name on Windows, if any. (Step 7) **Partly answered in Step 2 (2026-12-09):** no launcher on PATH (no `antigravity` command, no `bin\` shim). The app installs per user at `%LOCALAPPDATA%\Programs\antigravity\Antigravity.exe` (2.38.0). Detection probes that path, then Program Files, then `where.exe antigravity`. **Step 7 (2026-12-10, app 2.38.0):** Roundtable starts `Antigravity.exe <folder>` detached, with the folder as the only argument; the app started and its process command line held the folder. I couldn't see the window to confirm it loaded that folder (the title stayed "Antigravity"), so check that when you test Step 7. If the app isn't found or won't start, the page copies the folder path instead.
5. Is the npm name `roundtable` free? (Step 15)
6. How to tell whether `agy` is signed in without starting a session. **Answered:** agy has no auth command, but `agy usage --json` answers `"status":"SUCCESS"` only when signed in (no AI usage spent, about 2 s). The checklist uses that; failures count as signed out only when the message mentions signing in. The signed-out message text hasn't been seen yet. Claude Code has `claude auth status --json`; Roundtable reads only its `loggedIn` field.
7. What exactly does `agy usage --json` print? (Step 10) The reader walks the JSON for `remaining_fraction` and tells the 5-hour and weekly buckets apart by the words around them, so check the meters against `agy usage` on Samit's PC once and record the shape here. **Partly answered 2026-12-14:** each group names its models in words ("Models within this group: Gemini 4 Hydrogen"); a free plan lists Hydrogen only, and agy refuses Carbon and Neon there ("not recognized as a known model").
8. Codex CLI on Windows (2026-12-12): does `codex exec --json --sandbox workspace-write resume <id> "<prompt>"` take the flags in that order, does `codex login status` exit non-zero when signed out, and does the sandbox let it run `npm.cmd` in the worktree? Check on the first real Codex task. **Partly answered 2026-12-16 (codex-cli 0.177.3):** `npm.cmd` runs in the sandbox. Plain `npm` failed with "Cannot find module npm-cli.js" when npm had been updated globally: the sandbox runs as its own Windows user, which can see `%APPDATA%\npm` but not open the files there. Roundtable now sets `npm_config_prefix` to Node's own folder for sandboxed Codex runs (`sandboxNpmEnv`). With Windows' default script policy, PowerShell blocks `npm.ps1` altogether, so Codex's TASK.md also says to use `npm.cmd`. `codex sandbox <command>` tries a command in the sandbox without using any AI.
9. ~~Does Codex report rate limits anywhere a program may read?~~ Answered 2026-12-12: not in `codex exec --json` (its `turn.completed` has token counts only), but every session file gets `token_count` lines with `rate_limits` (codex-rs protocol `RateLimitSnapshot`). Codex meters now read those lines from Roundtable's own runs' session files (`server/usage/codex-sessions.ts`). Plus plan: primary = 5 hours, secondary = weekly; free plan: one weekly window. Check on Samit's PC that the bars match Codex's `/status`.
10. Model and effort flags on Samit's PC (2026-12-13): do the installed `claude`, `codex` and `agy` take the model names and effort levels in A5 (`claude.cmd --model sonnet --effort low`, `codex.cmd exec -m gpt-6.1-terra -c model_reasoning_effort=low`, `agy.exe --model gemini-4-hydrogen-low`)? If one refuses, the run falls back to the CLI's defaults and logs it; update the catalog then. Answered 2026-12-14 on the PC test: yes, all three answered with `--model haiku --effort low`, `-m gpt-6.1-terra -c model_reasoning_effort=low` and `--model gemini-4-hydrogen-low` (claude 2.1.346, codex-cli 0.177.3, agy 1.5.30).
11. Are the usage weights in `shared/models.ts` close? Compare a few runs' meters before and after (e.g. Haiku vs Sonnet on the same kind of task) and adjust `cost`. The router's pass rates don't depend on them, only its idea of cheap.
