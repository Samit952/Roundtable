<div align="center">

# Roundtable

### Your AI coding tools, working together as one team.

Give Claude Code, Codex and Antigravity one project. Roundtable splits the work, hands each task to the right AI, checks the result, and sends you a pull request to merge.

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Windows](https://img.shields.io/badge/platform-Windows-0078D6)
![Node 22.13+](https://img.shields.io/badge/node-22.13%2B-339933)
![Runs locally](https://img.shields.io/badge/runs-100%25%20on%20your%20PC-success)

[Quick start](#quick-start) · [How it works](#how-it-works) · [Features](#what-you-get) · [Cost](#what-it-costs) · [Savings](#how-much-usage-it-saves) · [Demo mode](#try-it-without-spending-any-usage) · [Phone alerts](#get-notifications-on-your-phone) · [FAQ](#faq)

</div>

<p align="center"><a href="docs/trailer.mp4"><img src="docs/trailer.webp" alt="Roundtable trailer: three AIs build at the same time, the Chair checks their work, and each task lands as a pull request" width="900"></a></p>
<p align="center"><a href="docs/trailer.mp4">Watch the full trailer with narration and sound (MP4, 90 seconds)</a></p>

---

## The problem

If you use more than one AI for coding, your day probably looks like this:

- Copy a task into Claude Code. Wait.
- Copy the next one into Codex. Wait.
- Hit a usage limit. Switch tools. Explain the whole project again.
- Forget which AI changed which file, and clean up when two of them edit the same thing.

You end up being the manager, the messenger and the tester for a bunch of AIs that can't see each other.

## The fix

Roundtable puts all of them at **one table**. You type what you want in plain words, like *"Add a contact page and fix the broken RSS feed."* Then:

1. A manager AI called **the Chair** turns it into small tasks.
2. Each task goes to the AI that fits it best **and** still has usage left.
3. The AIs work **at the same time**, each in its own copy of your project, so none of them overwrites another's files.
4. When one finishes, Roundtable runs your tests (once you name them, see [Quick start](#quick-start)) and the Chair **checks the work**. If it's not right, it goes back with notes.
5. Good work shows up as a **pull request**. You merge it, even from the GitHub app on your phone.

It all runs on your own computer, with the AI logins you already have. Nothing is hosted, and there's no account to make.

---

## How it works

```mermaid
flowchart LR
    You["🧑 You<br/>'Add a contact page<br/>and fix the RSS feed'"] --> Chair["🪑 The Chair<br/>plans the tasks"]
    Chair --> C["Claude Code<br/>website code"]
    Chair --> X["Codex CLI<br/>tests and fixes"]
    Chair --> A["Antigravity CLI<br/>writing and research"]
    C --> Check{"✅ Chair checks<br/>+ your tests"}
    X --> Check
    A --> Check
    Check -- "not yet" --> Chair
    Check -- "passes" --> PR["📬 Pull request<br/>you merge"]
```

A few words you'll see everywhere:

| Word | What it means |
|---|---|
| **Table** | One project you connect (a folder with git, and optionally its GitHub repo). |
| **Seat** | One AI at the table, with a job. Example: Claude Code, job "website code". |
| **Chair** | The AI that plans and reviews. You pick which one. |
| **Task** | One small piece of work for one seat. |
| **Check** | The Chair's review of a finished task, plus your project's own test command, set as **Check command** in Table settings. |
| **Notes** | Shared notes every AI reads before it starts and adds to when it's done, so they know what the others did. |

---

## What you get

- 🖥️ **One screen for everything.** Tasks on the left, a live map of the work in the middle with a chat bar, and each AI's usage on the right.
- 🪑 **A Chair that plans and double-checks.** It proposes a plan for you to approve, then reviews every finished task and sends it back with feedback until it passes, or until you step in.
- ⚡ **Real teamwork, not taking turns.** Several AIs work at once in separate copies of your project. Each one hears which files the others are changing, leaves those alone, and finishes that part once the other work is merged. When two tasks still change the same lines, Roundtable sends the later one back to put both together.
- 💸 **Saves your usage.** Each task gets the cheapest AI, model and effort level that should still pass the check. If a check fails, it steps up the effort, then the model.
- 📊 **Usage meters and alerts.** See how much of each AI's 5-hour and weekly limit is gone. Get a heads-up at 75% and 90%, and choose what happens when one runs out: wait, move the task to another AI, or ask you.
- 📱 **Phone notifications** through the free ntfy app: a task is ready to merge, needs you, failed, or an AI is running low. [Set it up in 2 minutes](#get-notifications-on-your-phone).
- 🐙 **GitHub built in.** Every finished task is a pull request. Give a GitHub issue from you or your team the label `roundtable` and it becomes a task, and the issue closes itself when the work is merged.
- 😴 **Sleep-proof.** Close the laptop mid-task, or restart Roundtable. Work picks up where it left off.
- 🧠 **Learns what works.** Every checked run is saved (which AI, which model, how hard the task was, pass or fail), and the next task is routed using it. You can download it as data, too: see [docs/ROUTING-DATA.md](docs/ROUTING-DATA.md).

---

## What it costs

**Roundtable itself is free** (MIT license). It has no plan of its own and never asks you to pay. It runs the AI programs you already have, signed in with your own plans, so the only cost is whatever those plans cost you.

- **Just looking around:** nothing at all. [Demo mode](#try-it-without-spending-any-usage) needs no AI and no account.
- **The real thing:** at least one of **Claude Code** or **Codex CLI**, because the Chair (the AI that plans and checks the work) has to be one of those two.
- **Cheapest real setup:** one of those as your Chair, plus Antigravity on its free plan as an extra worker.

| AI | Cheapest way to use it here | Can be the Chair? | Pricing |
|---|---|---|---|
| Claude Code | Claude Pro or higher, or pay-as-you-go API credits. Not on the Free plan. | ✅ | [claude.com/pricing](https://claude.com/pricing) |
| Codex CLI | ChatGPT Plus or higher, or an OpenAI API key paid per use. Free and Go only get Codex in the desktop app, not the CLI. | ✅ | [Codex pricing](https://developers.openai.com/codex/pricing) |
| Antigravity CLI | The free plan works: a weekly quota and Gemini models only. | ❌ | [Antigravity plans](https://antigravity.google/docs/plans) |

Plans change, so check each company's own page before you buy anything. Roundtable never uses your AI logins itself; it only starts the official programs, which sign in on their own.

---

## How much usage it saves

AI plans come with usage limits. Claude Code and Codex each have a **5-hour limit** and a **weekly limit**, and when one runs out, you wait. Roundtable stretches them by giving each task to the AI that should use the least, so the one you rely on most lasts longer.

We tested it: the same six small tasks, first with one AI working alone, then with the Roundtable team. We read the usage meters before and after. Every run finished all six tasks, with no major bugs.

### Less of your limit used

| | Alone | Roundtable team | What the meter showed | What we claim |
|---|---|---|---|---|
| **Claude's 5-hour limit** (Claude as Chair) | 15 points | 1 point | about 15x less | **at least 5x less** |
| **Codex's 5-hour limit** (Codex as Chair, best model) | 7 points | 3 points | a bit over 2x less | **at least 1.5x less** |
| **Codex's 5-hour limit** (Codex as Chair, default settings) | about 2 points | about 2 points | no difference | **no saving** |

One point is 1% of that limit.

### More work done

| | Alone | Roundtable team | Difference |
|---|---|---|---|
| **Small tasks one full Claude 5-hour limit could cover** | about 55 | at least 300 | **at least 5x more** |
| **Small tasks one full Codex 5-hour limit could cover** (best model) | about 85 | at least 150 | **at least 1.5x more** |
| **Time for six tasks**, Claude as Chair | 4 minutes | 2.5 minutes | **about 1.6x faster** |
| **Time for six tasks**, Codex as Chair, best model | 5.5 minutes | 3.5 minutes | **about 1.6x faster** |
| **Time for six tasks**, Codex as Chair, default settings | 10.5 minutes | 6 minutes | **about 1.75x faster** |

The team was faster partly because AIs can work at the same time, and partly because it used lighter, quicker models. The "could cover" numbers are worked out from the six-task test, not from running hundreds of tasks. Claude's "about 55" uses our estimate of about 11 points for the six tasks, not the 15 the meter showed, because the chat running the test used some of that limit (see [Why we claim less than the meter showed](#why-we-claim-less-than-the-meter-showed)). The team numbers treat each meter reading as one point higher, since a reading of 1 could really be almost 2. In real use, another AI's limit or a weekly limit could run out first.

### Is it worth it?

- **You mostly use Claude Code:** yes. That's where we saw the biggest saving.
- **You mostly use Codex on its best model:** yes, but the saving is smaller.
- **You mostly use Codex on default settings:** not to save usage, but the work finished sooner.
- **The trade-off:** the team runs had 1 to 3 minor bugs each, and the alone runs had 0 or 1. Look over each pull request before you merge it.

### Why we claim less than the meter showed

- **The meters are rough.** Claude's and Codex's only show whole percents, so 1 point could really be almost 2.
- **Some of Claude's 15 points was us.** The Claude chat running the test used the same limit. Without it, we estimate the tasks took about 11. About 11 ÷ 2 is a little over 5x.
- **It was a small test.** Six easy tasks, one run of each setup. Bigger or harder work could save more or less.
- **The work moved, it wasn't free.** The team used the other AIs' limits, often with cheaper models.

<details>
<summary><b>All the numbers, from all seven runs</b></summary>

How many points each limit went up, shown as 5-hour / weekly:

| Run | Claude | Codex | Antigravity | Who did the tasks | Minutes | Bugs (major / minor) |
|---|---|---|---|---|---|---|
| **Claude alone** (Opus 5.5) | 15 / 1 | not used | not used | Claude 6 | 4 | 0 / 1 |
| **Team, Claude as Chair** | 1 / 0 | 0 / 0 | 0.8 / 1 | Codex 3, Antigravity 3 | 2.5 | 0 / 2 |
| **Team, Claude as Chair**, Claude on Haiku | 1 / 0 | 0 / 0 | 0.2 / 0 | Claude 3, Codex 2, Antigravity 1 | 2.5 | 0 / 1 |
| **Codex alone**, default settings | not used | about 2 / 1 or less | not used | Codex 6 | 10.5 | 0 / 0 |
| **Team, Codex as Chair**, default settings | not used | about 2 / 0 | 1.1 / 0.3 | Codex 4, Antigravity 2 | 6 | 0 / 3 |
| **Codex alone**, best model | not used | 7 / 1 | not used | Codex 6 | 5.5 | 0 / 1 |
| **Team, Codex as Chair**, best model | not used | 3 / 0 | 2.2 / 0 | Antigravity 6 | 3.5 | 0 / 2 |

- **0 doesn't mean free.** It means the meter didn't move.
- **"About"** means a reading was taken just before that run's last check, so the real number could be slightly different.
- **Minutes** run from approving the plan to the last task being ready to merge.
- **"Best model"** is GPT-6.3 Astra on medium effort, for Codex's planning, tasks and checks.

</details>

<details>
<summary><b>How it was tested</b></summary>

- **Setup:** the same request and the same tiny website each time, in December 2026, with Claude on the Pro plan. Alone runs used *Best quality* and team runs used *Save usage*. Roundtable planned and checked the work in every run, including the alone ones.
- **Not the same model twice.** In the team runs, Roundtable often gave the work to lighter models (gpt-6-luna and gemini-4-hydrogen). So this shows what the whole setup saves, not how the models compare.
- **Later runs had a head start.** Roundtable learns from past results, so later runs were routed using the earlier ones.
- **Bugs:** every result got the same checks, in a real browser and with deliberately broken code. Minor bugs were gaps in the tests, dark mode failing when the browser blocks storage, and FAQ answers that made things up.

</details>

---

## Quick start

**You need:** Windows, [Node.js](https://nodejs.org) 22.13 or newer, [Git](https://git-scm.com/download/win), and **Claude Code or Codex CLI** (Antigravity CLI is an extra), signed in once the normal way (see [What it costs](#what-it-costs)). Git also has to know your name and email, which go into every commit: `git config --global user.name "Your Name"` and `git config --global user.email "you@example.com"`.

| AI | How to sign in once |
|---|---|
| Claude Code | install it, run `claude` (or `claude.cmd` if you installed it with npm), sign in |
| Codex CLI | install it, run `codex.cmd login` |
| Antigravity CLI | install it, run `agy.exe`, sign in |

Optional but recommended: the [GitHub CLI](https://cli.github.com), then run `gh auth login` once. That turns on pull requests, and lets you turn on issue sync in Settings.

Then, in **PowerShell**:

```powershell
git clone https://github.com/Samit952/Roundtable.git
cd Roundtable
npm.cmd install
npm.cmd start
```

Your browser opens on Roundtable. Pick a project folder (or paste a GitHub link), choose your Chair, and press **Open the table**. Type your first request in the chat bar, approve the plan, and watch it go.

**Turn on your tests:** open the gear at the top right (Table settings) and fill in **Check command**, like `npm.cmd test`. It runs after every task and costs no AI usage. If your project has a test script, the box offers it. Until you set one, no tests run and only the Chair looks at the work. On Windows the command runs in `cmd`, so join two commands with `&&`. A file that git ignores (like `.env`) isn't in the AIs' copies: if your tests need one, start the command with a copy, like `copy "C:\code\site\.env" .env && npm.cmd test`.

> **Why `npm.cmd` and not `npm`?** PowerShell blocks the `npm` script on a lot of Windows machines. `npm.cmd` always works.

---

## Try it without spending any usage

Want to look around first? Demo mode opens a pretend project with tasks in every state, fake AIs that "work" on their own, usage bars and alerts. No real AI is started and no usage is spent.

```powershell
npm.cmd start -- --demo
```

It runs on its own port with its own data, starts fresh every time, and never touches your real projects. It's also the easiest way to take screenshots or record a demo.

---

## The AIs (seats)

| Seat | What Roundtable runs | Good at |
|---|---|---|
| **Claude Code** | The official `claude` program, with your own Claude plan | Website and app code. Great Chair. |
| **Codex CLI** | The official `codex` program, with your ChatGPT plan or API key | Tests, fixes and small features. Great Chair. |
| **Antigravity CLI** | The official `agy` program, with your own Google AI plan | Writing, research, pages and media scripts |

Turn any seat off, or change its job, per project. The Chair can be Claude Code or the Codex CLI.

---

## Is it safe?

These rules are built in:

1. **Only your computer can open it.** The server only listens on your own machine and needs a secret key, so other websites and other computers can't reach it.
2. **Your AI logins stay yours.** Roundtable never reads, copies or sends any AI login. It only starts the official AI programs, unchanged.
3. **Your main branch is never touched.** AIs work on their own branches. Roundtable only merges a pull request if *you* turn on Auto-merge for that project (it's off by default), and only after one more check.
4. **Separate copies.** Each AI works in its own copy of your project, never in your actual folder.
5. **Limited permissions, not a locked box.** The AIs may edit files in their copy and run git, npm, node and your check command without asking you. Claude Code and Antigravity are refused anything else, and Codex runs its commands in its own sandbox. But a script that an AI writes and runs with node can do anything you can do on this computer, and so can the check command, which Roundtable runs on the AI's work. Use Roundtable for projects whose code you would run yourself. Claude Code uses your own settings, not hooks or MCP servers a project brings along, unless you turn those on for a project you trust (Table settings).
6. **No secrets in prompts.** Roundtable keeps `.env` files and anything that looks like a key out of the prompts, notes and logs it writes. An AI's copy only has the files that git has, so a `.env` that git ignores isn't in it. Every AI is told not to read such files, and Claude Code refuses to open them, but a script it runs still could. Before a branch goes to GitHub, Roundtable looks through its new commits, and asks you first when a file or line looks like a secret.
7. **One account per AI.** Roundtable never swaps accounts to dodge usage limits.

---

## FAQ

<details>
<summary><b>Does it cost anything?</b></summary>

Roundtable is free and open source. Each AI uses your existing plan (Claude Pro or Max, ChatGPT, Google AI Pro) exactly like it would if you ran it yourself.
</details>

<details>
<summary><b>Do I need all three AIs?</b></summary>

No. Claude Code or Codex CLI is enough to start; Antigravity CLI is an extra, since it can't be the Chair. Any AI that isn't installed or signed in says so on its card and gets skipped.
</details>

<details>
<summary><b>Do I need GitHub?</b></summary>

No. With a plain local folder, finished work waits in Review on its own branch. With GitHub and `gh`, every task becomes a pull request and you can sync issues.
</details>

<details>
<summary><b>Is this allowed by the AI companies?</b></summary>

Roundtable only starts each official program in its normal "headless" mode on your own computer, with your one login, the same as running it from a script. It never touches their login files and never switches accounts.
</details>

<details>
<summary><b>My laptop went to sleep in the middle of a task. Now what?</b></summary>

Nothing. When it wakes up, Roundtable notices and keeps going from where the work was. The same happens if you close Roundtable and start it again.
</details>

<details>
<summary><b>What happens when an AI runs out of usage?</b></summary>

You choose per project: the task waits until that AI is back, moves to another AI with room, or Roundtable asks you. You get an alert either way.
</details>

<details>
<summary><b>Does it work on Mac or Linux?</b></summary>

Not officially yet. It's built and tested for Windows first. The code is written to be cross-platform, and Mac and Linux are on the to-do list.
</details>

<details>
<summary><b>Where does my data go?</b></summary>

It stays on your computer, in `%LOCALAPPDATA%\Roundtable`. The only things that leave are what the AI programs themselves send, your pushes and pull requests on GitHub, and, only if you turn them on, GitHub issues with your tasks' titles and details and phone notifications.
</details>

---

## Get notifications on your phone

Roundtable can buzz your phone when something needs you, so you don't have to sit and watch the screen. It uses [ntfy](https://ntfy.sh), a free notification app. No account, no sign-up.

**On your phone**

1. Install **ntfy**: [Google Play](https://play.google.com/store/apps/details?id=io.heckel.ntfy), [F-Droid](https://f-droid.org/packages/io.heckel.ntfy/) or the [App Store](https://apps.apple.com/us/app/ntfy/id1625396347).

**In Roundtable**

2. Open a project, then click the **gear icon** in the top bar and scroll down to **Phone notifications**.
3. You'll see a QR code and your own private topic name (it starts with `roundtable-`). Roundtable made it for you the first time you opened this.
4. Subscribe to it on your phone, either way works:
   - Scan the QR code with your phone's camera, or
   - In the ntfy app, tap **+**, then paste the topic (use **Copy topic** in Roundtable and send it to yourself) and tap **Subscribe**.
5. Back in Roundtable, press **Send test**. Your phone should buzz with "Roundtable test" within a few seconds.
6. Flip the **Phone notifications** switch **on**. It starts off, so nothing is sent until you say so.
7. Under **Push me when**, untick anything you don't want. All of these start on:

| Push | When it's sent |
|---|---|
| A PR is ready for review | A task passed its check. Tap the push to open the PR on GitHub. |
| A task needs you | The Chair wants you to decide what's next. |
| A task failed | An AI stopped and couldn't finish. |
| Every task in a plan is done | The whole plan you approved is finished. |
| A usage alert | An AI crossed one of your usage alert levels (75% and 90% by default). |
| A seat is out of usage | An AI hit its limit. |

One setup covers every project you connect.

<details>
<summary><b>The test didn't arrive</b></summary>

- Check that the topic in the ntfy app matches the one in Roundtable exactly.
- Make sure ntfy is allowed to send notifications in your phone's settings, and isn't being put to sleep by battery saver.
- If Roundtable shows a red "The last push didn't go out" message, your PC couldn't reach the ntfy server. Check your internet or firewall.
</details>

<details>
<summary><b>Is it private?</b></summary>

Anyone who knows your topic name can read your pushes, so don't share it or post a screenshot of it. The name is long and random, so nobody will guess it. If it ever leaks, press **New topic** in Roundtable and subscribe to the new one on your phone. Pushes only hold the task title, the project name and a short note, never your code.
</details>

<details>
<summary><b>Can I use my own ntfy server?</b></summary>

Yes. Put its address in the **ntfy server** box (for example `https://ntfy.example.com`), press **Save**, and subscribe to the topic on that server in the app. Leave it as `https://ntfy.sh` if you don't run one.
</details>

---

## Handy settings

Open them with the gear icon in the top bar.

- **Models and usage:** choose *Save usage*, *Balanced* or *Best quality*, or pin a model and effort for any AI.
- **Base branch:** the branch tasks start from and pull requests go into. Roundtable takes your GitHub default, and you can pick another: tasks that already started keep theirs.
- **Usage:** alert levels and what happens when an AI runs out.
- **Phone notifications:** see [Get notifications on your phone](#get-notifications-on-your-phone).
- **GitHub Issues:** off until you turn on sync. Then each new task gets an issue with its title and details, and issues you label `roundtable` become tasks. Issues written by people outside the project are skipped, so a stranger can't give your AIs work; Settings shows how many. Add a `seat:claude`, `seat:codex` or `seat:agy` label to pick which AI takes the issue; the task then starts by itself. A taken issue gets the `roundtable:taken` label, so a second computer leaves it alone.
- **Keep awake while working:** stops the PC from sleeping while AIs are busy.

Keyboard shortcuts: **N** new task, **/** chat, **?** help and the tour.

---

## What's next

Ideas on the list, not promises:

- Mac and Linux support
- `npx roundtable` with no clone needed
- A guide for adding your own AI as a seat
- A morning summary push ("3 PRs waiting, Claude at 40%")
- Opening the Roundtable screen from your phone

Got an idea or found a bug? [Open an issue](https://github.com/Samit952/Roundtable/issues).

---

## For developers

```powershell
npm.cmd install
npm.cmd run dev      # server and web app with hot reload
npm.cmd run check    # typecheck, lint and tests
npm.cmd run build
```

The code lives in `server/` (the local API, the Chair, seats and runs), `web/` (the screen) and `shared/` (types both use). Pull requests are welcome: run `npm.cmd run check` before you open one.

---

<div align="center">

**If Roundtable saves you some copy-pasting, a ⭐ helps other people find it.**

Made by [Samit Myaka](https://github.com/Samit952) · [MIT License](LICENSE)

</div>
