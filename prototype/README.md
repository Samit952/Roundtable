# Roundtable prototype

A clickable UI prototype of Roundtable, the app from PLAN.md that runs several AI coding agents on one GitHub repo with a Chair that plans, assigns and checks the work.

Everything here is fake. There are no AI calls, no backend, no GitHub calls and no real terminals. Timers in the browser stand in for agents doing work.

Stack: Vite, React, TypeScript, Tailwind v4 and @xyflow/react, the same as the real project, so the components can be lifted over.

## Run it

It's its own package, separate from the real app in `web/` and `server/`. From the repo root on Windows:

```
npm.cmd --prefix prototype install     # first time only
npm.cmd run prototype                  # http://localhost:5173
```

Or inside this folder: `npm.cmd install`, `npm.cmd run dev`, `npm.cmd run build` (type-checks, then builds to `prototype/dist/`), `npm.cmd run preview`. Node 20 or newer. Don't run it at the same time as `npm.cmd run dev` from the root, since both want port 5173.

## The seam (where the real backend plugs in)

`src/state/store.tsx` is the only file that imports `src/data/fixtures.ts`. Every component reads the screen through `useStore()` (`{ state, actions }`) and `useDerived()`, and never touches the fake data or timers directly. To wire this design to the real server, replace `store.tsx` with a version that fills the same `State` from the API (and its event stream) and turns each action into an API call. The components and `src/types.ts` can move over as they are.

## What's fake, and where it lives

- **All starting data**: `src/data/fixtures.ts`. The table (AI-News-Website), the five seats and their usage, the tasks and their check rounds, notes, alerts, the Chair chat, the canned plan the Chair "writes", and the log lines a working seat "prints". Edit this file to change what the screen shows.
- **The fake engine**: `src/state/store.tsx`. One reducer plus timers. Every 3.5 seconds a working Claude Code task gets a log line; after a few lines it goes to Check, then to review with a PR. A queued task starts when its seat is free and the tasks it depends on are Done. Sending the Chair a goal shows "planning" and then a plan after about 2 seconds.
- **GitHub**: "Merge on GitHub" and the PR and issue numbers are made up. In the prototype the merge link doesn't leave the page; it shows a note and marks the task Done.
- **Usage limits**: the 5-hour and weekly bars are numbers in the fixtures. "I hit the limit" on a seat card and "Pretend the limit reset" let you drive the limit states by hand.

## States to try

- **Seat out of usage**: task #13 (Antigravity CLI is at its limit). "Move to another seat" or "Wait".
- **Check round asking you**: task #15, round 3 of 3. "Approve and open the PR", or send feedback for another round.
- **Finished, ready to merge**: task #12, with "Merge on GitHub".
- **Handoff to a chat app**: task #14 (Gemini app). Copy the prompt, paste an answer back.
- Also: a running task (#16), a Check in progress (#17), a queued task (#19), one the Chair will fill in (#18), a failed one (#11) and Done ones.

Keys: `N` new task, `/` talk to the Chair, `↑` `↓` move through tasks, `?` all shortcuts, `Esc` closes things.

## Layout of the code

```
src/
  App.tsx                  three columns on desktop, bottom tabs under 1024px
  index.css                colour tokens (dark and light), seat colours, type scale, motion
  types.ts                 Table, Seat, Task, CheckRound, Note, Plan (PLAN.md A8 shape)
  data/fixtures.ts         all fake data
  state/store.tsx          reducer, actions, fake timers
  lib/meta.ts              seat names and colours, task state labels and order
  components/
    TopBar.tsx             table switcher, branch, theme, settings
    TaskList.tsx           left: tasks grouped by state, GitHub issue badges
    Middle.tsx             middle: task header, action card, graph, live log
    ActionCard.tsx         the card for each state (limit, approval, merge, handoff...)
    flow/                  workflow graph: Chair -> seat -> Check loop -> PR -> merge
    ChatBar.tsx            talk to the Chair, @seat mentions, plan model picker
    RightPanel.tsx         right: alerts, seats and usage (75% alert line), notes
    TaskDrawer.tsx         task details: overview, log, changes, checks
    Dialogs.tsx            new task, shortcuts, settings, toasts
    ui.tsx                 buttons, badges, meters, dialog
```

Words follow PLAN.md: Table, Seat, Chair, Task, Run, Check, Handoff, Notes.

Theme follows the toggle in the top bar (dark by default) and is kept in localStorage. Motion is turned off when the system asks for reduced motion.
