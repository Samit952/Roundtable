# Graph Report - Roundtable  (2026-12-12)

## Corpus Check
- 156 files · ~119,461 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 6 file(s) not represented in the graph (top: (none) 3, .jsonl 2, .zip 1)

## Summary
- 1587 nodes · 4731 edges · 74 communities (65 shown, 9 thin omitted)
- Extraction: 98% EXTRACTED · 2% INFERRED · 0% AMBIGUOUS · INFERRED: 111 edges (avg confidence: 0.85)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `45497629`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- redactSecrets
- shared/types.ts
- github.ts
- TablePage.tsx
- web/src/components/Middle.tsx
- web/src/components/ui.tsx
- web/src/components/Middle.tsx
- prototype/package.json
- store.tsx
- Part B: Step-by-step build guide
- manager.ts
- Chair
- detect.ts
- TaskInfo
- compilerOptions
- prototype/src/App.tsx
- schemas.ts
- CheckLoop
- app.ts
- check.test.ts
- db/runs.ts
- web/src/components/flow/buildFlow.ts
- api/tasks.ts
- server/index.ts
- prototype/src/components/Middle.tsx
- prototype/src/components/flow/buildFlow.ts
- ref_node_path
- useStore
- prototype/src/components/ui.tsx
- plans.ts
- chair.test.ts
- .execute
- runner.ts
- manager.test.ts
- web/src/components/TaskDrawer.tsx
- devDependencies
- prompts.ts
- compilerOptions
- ref_node_os
- tasks.test.ts
- check.ts
- RunHistory.tsx
- compilerOptions
- dependencies
- db/tables.ts
- notes.test.ts
- task-files.ts
- chair.ts
- code-map.yml
- Welcome
- package.json
- handoffs.test.ts
- RunEventData
- graph.ts
- getTable
- .runSeat
- agy-stream.ts
- PlanReview.tsx
- better-sqlite3
- Code map (Graphify)
- scripts
- eslint.config.js
- AGENTS.md
- Roundtable prototype
- RunManagerOptions
- graphify-setup.sh
- CLAUDE.md
- @vitejs/plugin-react@^6.3.1
- fake-claude.mjs
- Props
- Props
- allowScripts
- repository
- README.md

## God Nodes (most connected - your core abstractions)
1. `TaskInfo` - 51 edges
2. `redactSecrets()` - 45 edges
3. `cx()` - 42 edges
4. `getTask()` - 38 edges
5. `RunManager` - 35 edges
6. `useStore()` - 34 edges
7. `cx()` - 33 edges
8. `TableInfo` - 33 edges
9. `RunEventData` - 31 edges
10. `getTable()` - 30 edges

## Surprising Connections (you probably didn't know these)
- `The seam (where the real backend plugs in)` --references--> `useStore()`  [INFERRED]
  prototype/README.md → prototype/src/state/store.tsx
- `The seam (where the real backend plugs in)` --references--> `State`  [INFERRED]
  prototype/README.md → prototype/src/state/store.tsx
- `The seam (where the real backend plugs in)` --references--> `useDerived()`  [INFERRED]
  prototype/README.md → prototype/src/state/store.tsx
- `TaskForm()` --calls--> `titleFrom()`  [EXTRACTED]
  web/src/components/TaskForm.tsx → shared/chat.ts
- `submit()` --calls--> `titleFrom()`  [EXTRACTED]
  web/src/components/TaskForm.tsx → shared/chat.ts

## Import Cycles
- None detected.

## Communities (74 total, 9 thin omitted)

### Community 0 - "redactSecrets"
Cohesion: 0.17
Nodes (13): ClaudeResult, ClaudeStreamParser, extractForTheTeam(), isObj(), Json, MAX_RESULT_CHARS, num(), resultText() (+5 more)

### Community 1 - "shared/types.ts"
Cohesion: 0.06
Nodes (43): id, MAX_NOTE, noteBody, after, feedbackBody, id, pasteBody, startBody (+35 more)

### Community 2 - "github.ts"
Cohesion: 0.06
Nodes (58): app, db, fakeCheck, headers, root, token, baseRef(), bodyFile() (+50 more)

### Community 3 - "TablePage.tsx"
Cohesion: 0.08
Nodes (43): @tanstack/react-query, TableInfo, api, App(), Session, useChat(), HelpDialog(), MODEL_NAMES (+35 more)

### Community 4 - "web/src/components/Middle.tsx"
Cohesion: 0.12
Nodes (30): PLAN_MODELS, PlanModel, refresh(), useApprovePlan(), useCancelPlan(), useFill(), useSendChat(), CheckingNote() (+22 more)

### Community 5 - "web/src/components/ui.tsx"
Cohesion: 0.15
Nodes (19): roundText(), Props, subline(), TaskCard(), SeatBadge(), Size, Variant, variants (+11 more)

### Community 6 - "web/src/components/Middle.tsx"
Cohesion: 0.19
Nodes (31): ActionCard(), ApprovalCard(), CancelWaiting(), Card(), copyText(), DoneCard(), FailedCard(), HandoffCard() (+23 more)

### Community 7 - "prototype/package.json"
Cohesion: 0.07
Nodes (38): dependencies, @fontsource-variable/inter@^5.3.1, @fontsource-variable/jetbrains-mono@^5.3.1, lucide-react@^1.90.0, react@^19.3.1, react-dom@^19.3.1, @xyflow/react@^13.1.0, description (+30 more)

### Community 8 - "store.tsx"
Cohesion: 0.08
Nodes (34): alerts, chat, fakePlanFor(), liveLogScript, notes, otherTables, seats, table (+26 more)

### Community 9 - "Part B: Step-by-step build guide"
Cohesion: 0.05
Nodes (37): A10. Usage meters and alerts, A11. Notifications, A12. Git and GitHub, A13. Sleep, lid closed, restarts, A14. Safety rules (non-negotiable), A15. How it's built, A1. The idea in one paragraph, A2. Goals for v1 (+29 more)

### Community 10 - "manager.ts"
Cohesion: 0.13
Nodes (23): addRunError(), createRun(), endRun(), getRun(), runBaseSha(), setRunChanges(), setRunPid(), setRunSession() (+15 more)

### Community 11 - "Chair"
Cohesion: 0.21
Nodes (8): Chair, ChairError, enabledSeats(), Checked, addMessage(), movePlan(), ChatMessage, PlanInfo

### Community 12 - "detect.ts"
Cohesion: 0.05
Nodes (58): CommandResult, installIfNeeded(), MAX_CHECK_OUTPUT, runShell(), tailOf(), AGY_SETTINGS_FILE, agyPermissions(), agySettings() (+50 more)

### Community 13 - "TaskInfo"
Cohesion: 0.18
Nodes (11): runsApi(), getTask(), HandoffManager, checkStart(), RunError, CheckHooks, makeStarter(), isAutomaticSeat() (+3 more)

### Community 14 - "compilerOptions"
Cohesion: 0.07
Nodes (26): compilerOptions, noEmit, outDir, rootDir, sourceMap, exclude, extends, include (+18 more)

### Community 15 - "prototype/src/App.tsx"
Cohesion: 0.15
Nodes (18): App(), MobileTab, Shell(), HelpDialog(), NewTaskDialog(), reset(), submit(), Row() (+10 more)

### Community 16 - "schemas.ts"
Cohesion: 0.10
Nodes (25): ChairContext, CheckRequest, acceptance, checkFill(), checkPlan(), checkSchema, CheckVerdict, describeIssues() (+17 more)

### Community 17 - "CheckLoop"
Cohesion: 0.15
Nodes (8): CheckLoop, say(), stopped(), say(), settle(), addRunEvent(), moveTaskIf(), Starter

### Community 18 - "app.ts"
Cohesion: 0.17
Nodes (18): hono, AppOptions, AUTH_PATH, createApp(), app, db, host, token (+10 more)

### Community 19 - "check.test.ts"
Cohesion: 0.09
Nodes (20): prBody(), app, bus, checks, dataDir, db, fakeGh(), fixtures (+12 more)

### Community 20 - "db/runs.ts"
Cohesion: 0.19
Nodes (15): notesApi(), addNote(), asSeat(), deleteNote(), latestNotes(), listNotes(), listRuns(), NoteRow (+7 more)

### Community 21 - "web/src/components/flow/buildFlow.ts"
Cohesion: 0.13
Nodes (18): STATE_LABELS, buildTaskFlow(), add(), handlePositions(), labelBgStyle, labelStyle, place(), StepData (+10 more)

### Community 22 - "api/tasks.ts"
Cohesion: 0.08
Nodes (32): acceptance, createBody, dependsOn, details, firstIssue(), HEARTBEAT_MS, id, NO_RUNS (+24 more)

### Community 23 - "server/index.ts"
Cohesion: 0.09
Nodes (21): children, env, root, token, app, bus, chair, checks (+13 more)

### Community 24 - "prototype/src/components/Middle.tsx"
Cohesion: 0.21
Nodes (18): The seam (where the real backend plugs in), ChatBar(), kindColor, LiveLog(), Middle(), PlanHeader(), TaskHeader(), DiffBar() (+10 more)

### Community 25 - "prototype/src/components/flow/buildFlow.ts"
Cohesion: 0.15
Nodes (17): buildPlanFlow(), buildTaskFlow(), add(), handlePositions(), place(), stateWord(), StepData, StepFields (+9 more)

### Community 26 - "ref_node_path"
Cohesion: 0.15
Nodes (13): vitest, openDb(), loadMigrations(), migrate(), Migration, A15_TABLES, migrationsDir, packageRoot (+5 more)

### Community 27 - "useStore"
Cohesion: 0.32
Nodes (19): ActionCard(), ApprovalCard(), DoneCard(), FailedCard(), HandoffCard(), HandsOnCard(), LimitCard(), ReviewCard() (+11 more)

### Community 28 - "prototype/src/components/ui.tsx"
Cohesion: 0.16
Nodes (16): mentions, subline(), TaskCard(), TaskList(), GithubMark(), Size, Variant, variants (+8 more)

### Community 29 - "plans.ts"
Cohesion: 0.15
Nodes (20): approveBody, chatApi(), chatBody, fillBody, firstIssue(), id, createPlan(), getPlan() (+12 more)

### Community 30 - "chair.test.ts"
Cohesion: 0.09
Nodes (20): app, askGoal(), bus, chair, dataDir, db, dispatcher, fixtures (+12 more)

### Community 31 - ".execute"
Cohesion: 0.19
Nodes (3): shutdown(), RunManager, StartableSeat

### Community 32 - "runner.ts"
Cohesion: 0.15
Nodes (15): CHAIR_PROMPT, ChairAnswer, ChairCallInput, claudeChairCall(), isObj(), Json, readClaudeJson(), realGh() (+7 more)

### Community 33 - "manager.test.ts"
Cohesion: 0.12
Nodes (15): logText(), listRunEvents(), agyFixture, bus, dataDir, db, events(), fakeClaude (+7 more)

### Community 34 - "web/src/components/TaskDrawer.tsx"
Cohesion: 0.10
Nodes (28): SeatConfig, TaskState, formatTime(), queuedText(), StateChip(), waitingOnYou(), CHECKER_NAMES, CheckHistory() (+20 more)

### Community 35 - "devDependencies"
Cohesion: 0.10
Nodes (20): devDependencies, eslint@^10.16.0, tailwindcss@^4.3.5, @tailwindcss/vite@^4.3.5, tsx@^4.23.15, @types/better-sqlite3@^9.6.0, @types/node@^26.6.11, @types/react-dom@^19.3.0 (+12 more)

### Community 36 - "prompts.ts"
Cohesion: 0.38
Nodes (12): checkPrompt(), fillPrompt(), finish(), HOW_TO_PLAN, MODE_TEXT, notesSection(), planPrompt(), projectSection() (+4 more)

### Community 37 - "compilerOptions"
Cohesion: 0.12
Nodes (16): compilerOptions, isolatedModules, jsx, lib, module, moduleResolution, noEmit, noFallthroughCasesInSwitch (+8 more)

### Community 38 - "ref_node_os"
Cohesion: 0.39
Nodes (4): devTokenFile(), loadDevToken(), dirs, generateToken()

### Community 39 - "tasks.test.ts"
Cohesion: 0.11
Nodes (10): app, bus, db, fakeCheck, headers, token, Dispatcher, EventBus (+2 more)

### Community 40 - "check.ts"
Cohesion: 0.23
Nodes (10): CheckLoopOptions, CheckRow, createCheck(), getCheck(), listChecks(), parseList(), pendingFeedback(), setVerdict() (+2 more)

### Community 41 - "RunHistory.tsx"
Cohesion: 0.21
Nodes (16): RunEvent, LiveLog(), FILE_STATUS, RunDetail(), RunHistory(), STATUS_TEXT, took(), useTaskRuns() (+8 more)

### Community 42 - "compilerOptions"
Cohesion: 0.12
Nodes (16): compilerOptions, allowImportingTsExtensions, isolatedModules, jsx, lib, module, moduleResolution, noEmit (+8 more)

### Community 43 - "dependencies"
Cohesion: 0.11
Nodes (18): dependencies, better-sqlite3@^13.2.0, @fontsource-variable/inter@^5.3.1, @fontsource-variable/jetbrains-mono@^5.3.1, hono@^5.0.0, @hono/node-server@^2.1.11, lucide-react@^1.90.0, react@^19.3.1 (+10 more)

### Community 44 - "db/tables.ts"
Cohesion: 0.09
Nodes (29): zod@^4.6.7, zod, ApiDeps, cloneBody, connect(), connectBody, firstIssue(), folderPath (+21 more)

### Community 45 - "notes.test.ts"
Cohesion: 0.16
Nodes (13): app, bus, db, fakeCheck, folder, headers, root, token (+5 more)

### Community 46 - "task-files.ts"
Cohesion: 0.16
Nodes (6): BusyTask, FIXED_PROMPT, NoteLine, here, recorded, webPort

### Community 47 - "chair.ts"
Cohesion: 0.15
Nodes (14): ChairOptions, Retry, ChairCall, planningPlans(), createTask(), ChatParse, parseChat(), quickDraft() (+6 more)

### Community 48 - "code-map.yml"
Cohesion: 0.08
Nodes (23): concurrency, cancel-in-progress, group, jobs, rebuild, name, on, push (+15 more)

### Community 49 - "Welcome"
Cohesion: 0.12
Nodes (22): CheckId, CheckStatus, Checklist(), CheckRow(), ChecksState, CopyButton(), SkeletonRow(), STATUS_WORDS (+14 more)

### Community 50 - "package.json"
Cohesion: 0.14
Nodes (13): bugs, url, description, @types/react@^19.3.3, engines, node, homepage, @types/react (+5 more)

### Community 51 - "handoffs.test.ts"
Cohesion: 0.15
Nodes (11): bus, dataDir, db, handoffs, newTask(), opened, repo, root (+3 more)

### Community 52 - "RunEventData"
Cohesion: 0.27
Nodes (7): SeatParser, AgyStreamParser, isObj(), num(), parseAll(), SeatResult, RunEventData

### Community 53 - "graph.ts"
Cohesion: 0.13
Nodes (17): AnyNode, FitOnCountChange(), nodeTypes, PreviewNode, PreviewNodeData, Props, TaskNode, TaskNodeData (+9 more)

### Community 54 - "getTable"
Cohesion: 0.21
Nodes (13): setRunWorktree(), setTaskWorktree(), taskWorktree(), getTable(), branchStart(), buildContext(), busyTasks(), parsePorcelainZ() (+5 more)

### Community 56 - "agy-stream.ts"
Cohesion: 0.31
Nodes (5): Json, shortPath(), isSecretFile(), mentionsSecretFile(), SECRET_PATTERNS

### Community 57 - "PlanReview.tsx"
Cohesion: 0.19
Nodes (10): FillTask, PlanTask, SEAT_INFO, EditTask, fromEdit(), lines(), message(), PlanEditor() (+2 more)

### Community 58 - "better-sqlite3"
Cohesion: 0.43
Nodes (5): better-sqlite3, usageApi(), runsToday(), SEAT_IDS, UsageResponse

### Community 59 - "Code map (Graphify)"
Cohesion: 0.40
Nodes (4): Browsing it in Obsidian (optional), Code map (Graphify), Using it on your computer, What's in the repo

### Community 60 - "scripts"
Cohesion: 0.20
Nodes (10): scripts, build, check, dev, lint, prototype, serve, start (+2 more)

### Community 61 - "eslint.config.js"
Cohesion: 0.22
Nodes (8): @eslint/js@^10.0.1, eslint-plugin-react-hooks@^7.1.1, globals@^17.15.0, typescript-eslint@^8.75.0, @eslint/js, eslint-plugin-react-hooks, globals, typescript-eslint

### Community 63 - "Roundtable prototype"
Cohesion: 0.33
Nodes (5): Layout of the code, Roundtable prototype, Run it, States to try, What's fake, and where it lives

### Community 66 - "CLAUDE.md"
Cohesion: 0.29
Nodes (5): Code map (read this first), Commands (once Step 1 exists), How we work, Rules, What this is

### Community 71 - "allowScripts"
Cohesion: 0.67
Nodes (3): allowScripts, better-sqlite3, esbuild@0.28.2

### Community 72 - "repository"
Cohesion: 0.67
Nodes (3): repository, type, url

## Knowledge Gaps
- **9 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `TaskInfo` connect `TaskInfo` to `shared/types.ts`, `github.ts`, `TablePage.tsx`, `web/src/components/Middle.tsx`, `web/src/components/ui.tsx`, `web/src/components/Middle.tsx`, `manager.ts`, `Chair`, `schemas.ts`, `CheckLoop`, `check.test.ts`, `web/src/components/flow/buildFlow.ts`, `api/tasks.ts`, `chair.test.ts`, `manager.test.ts`, `web/src/components/TaskDrawer.tsx`, `prompts.ts`, `tasks.test.ts`, `check.ts`, `task-files.ts`, `chair.ts`, `handoffs.test.ts`, `graph.ts`, `PlanReview.tsx`?**
  _High betweenness centrality (0.063) - this node is a cross-community bridge._
- **Should `shared/types.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.06462585034013606 - nodes in this community are weakly interconnected._
- **Why does `@tanstack/react-query` connect `TablePage.tsx` to `web/src/components/TaskDrawer.tsx`, `web/src/components/Middle.tsx`, `web/src/components/Middle.tsx`, `RunHistory.tsx`, `dependencies`, `package.json`?**
  _High betweenness centrality (0.035) - this node is a cross-community bridge._
- **Should `github.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.05754475703324808 - nodes in this community are weakly interconnected._
- **Why does `TableInfo` connect `TablePage.tsx` to `shared/types.ts`, `github.ts`, `web/src/components/TaskDrawer.tsx`, `prompts.ts`, `web/src/components/Middle.tsx`, `web/src/components/Middle.tsx`, `web/src/components/ui.tsx`, `check.ts`, `Chair`, `db/tables.ts`, `notes.test.ts`, `task-files.ts`, `chair.ts`, `schemas.ts`, `CheckLoop`, `Welcome`, `getTable`, `PlanReview.tsx`?**
  _High betweenness centrality (0.031) - this node is a cross-community bridge._
- **Should `TablePage.tsx` be split into smaller, more focused modules?**
  _Cohesion score 0.07946127946127945 - nodes in this community are weakly interconnected._
- **Should `web/src/components/Middle.tsx` be split into smaller, more focused modules?**
  _Cohesion score 0.12222222222222222 - nodes in this community are weakly interconnected._