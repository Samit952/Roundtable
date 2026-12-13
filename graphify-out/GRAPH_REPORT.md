# Graph Report - Roundtable  (2026-12-13)

## Corpus Check
- 216 files · ~178,131 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 7 file(s) not represented in the graph (top: (none) 3, .jsonl 3, .zip 1)

## Summary
- 2190 nodes · 6765 edges · 93 communities (86 shown, 7 thin omitted)
- Extraction: 98% EXTRACTED · 2% INFERRED · 0% AMBIGUOUS · INFERRED: 163 edges (avg confidence: 0.85)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `02068b8a`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- checks.ts
- shared/types.ts
- check.ts
- TablePage.tsx
- web/src/components/Middle.tsx
- web/src/components/ui.tsx
- web/src/components/TaskDrawer.tsx
- prototype/package.json
- store.tsx
- Part A: What we are building
- vitest
- schemas.ts
- which.ts
- starter.ts
- compilerOptions
- prototype/src/components/Dialogs.tsx
- routing/router.ts
- TaskInfo
- web/src/components/ActionCard.tsx
- check.test.ts
- db/runs.ts
- ref_react
- api/tasks.ts
- server/index.ts
- prototype/src/components/Middle.tsx
- prototype/src/components/flow/buildFlow.ts
- ref_node_path
- useStore
- prototype/src/components/ui.tsx
- plans.ts
- chair.test.ts
- manager.ts
- usage/limits.ts
- manager.test.ts
- cx
- devDependencies
- app.ts
- compilerOptions
- outcomes.ts
- web/src/components/RightPanel.tsx
- SeatId
- web/src/components/Dialogs.tsx
- compilerOptions
- dependencies
- api/tables.ts
- notes.test.ts
- claude.ts
- chair.ts
- code-map.yml
- Welcome.tsx
- package.json
- EventBus
- redactSecrets
- components/Workflow.tsx
- limit-rules.ts
- worktrees.ts
- prompts.ts
- qr.ts
- Checklist.tsx
- Code map (Graphify)
- scripts
- eslint.config.js
- AGENTS.md
- Roundtable prototype
- resume.ts
- graphify-setup.sh
- CLAUDE.md
- db/tables.ts
- TableInfo
- PlanReview.tsx
- dispatcher.ts
- allowScripts
- repository
- notifier.ts
- claude-bridge.ts
- task-files.ts
- Part B: Step-by-step build guide
- api/usage.ts
- Roundtable
- service.ts
- UsageService
- git/issues.ts
- api/runs.ts
- Routing data: what Roundtable records, and how to use it
- readings.ts
- agents-md.ts
- .askChair
- Roundtable: the plan
- eslint@^10.16.0
- RunManagerOptions
- Props
- @types/node@^26.6.11

## God Nodes (most connected - your core abstractions)
1. `SeatId` - 60 edges
2. `TaskInfo` - 55 edges
3. `TableInfo` - 54 edges
4. `redactSecrets()` - 52 edges
5. `cx()` - 51 edges
6. `RunManager` - 49 edges
7. `vitest` - 48 edges
8. `EventBus` - 44 edges
9. `getTask()` - 43 edges
10. `getTable()` - 42 edges

## Surprising Connections (you probably didn't know these)
- `A8. The Chair: planning and the check loop` --references--> `assignableSeats()`  [INFERRED]
  PLAN.md → server/chair/chair.ts
- `A5. The seats in v1, and how Roundtable reaches each one` --references--> `modelRefused()`  [INFERRED]
  PLAN.md → server/routing/router.ts
- `Step 10. Usage meters, alerts, limit fallback ✅ done` --references--> `LimitService`  [INFERRED]
  PLAN.md → server/usage/limits.ts
- `The seam (where the real backend plugs in)` --references--> `useStore()`  [INFERRED]
  prototype/README.md → prototype/src/state/store.tsx
- `The seam (where the real backend plugs in)` --references--> `useDerived()`  [INFERRED]
  prototype/README.md → prototype/src/state/store.tsx

## Import Cycles
- None detected.

## Communities (93 total, 7 thin omitted)

### Community 0 - "checks.ts"
Cohesion: 0.23
Nodes (9): CheckRow, createCheck(), getCheck(), listChecks(), parseList(), pendingFeedback(), setVerdict(), toCheck() (+1 more)

### Community 1 - "shared/types.ts"
Cohesion: 0.08
Nodes (29): SeatModels, ApiError, ApprovePlanRequest, ChatRequest, CloneRequest, ConnectRequest, CreateNoteRequest, CreateTaskRequest (+21 more)

### Community 2 - "check.ts"
Cohesion: 0.10
Nodes (32): say(), CheckLoopOptions, CONFLICT_FEEDBACK, MAX_CONFLICT_FIXES, POLL_MS, prBody(), WAIT_FEEDBACK, waitFeedback() (+24 more)

### Community 3 - "TablePage.tsx"
Cohesion: 0.08
Nodes (42): App(), Session, HelpDialog(), NewTaskDialog(), SettingsDialog(), Mark(), readTheme(), Shell() (+34 more)

### Community 4 - "web/src/components/Middle.tsx"
Cohesion: 0.14
Nodes (24): parseChat(), refresh(), useApprovePlan(), useCancelPlan(), useFill(), useSendChat(), ChatBar(), ChatBarReady() (+16 more)

### Community 5 - "web/src/components/ui.tsx"
Cohesion: 0.11
Nodes (27): STATE_LABELS, TaskState, useChat(), roundText(), StateChip(), FillBar(), Props, subline() (+19 more)

### Community 6 - "web/src/components/TaskDrawer.tsx"
Cohesion: 0.09
Nodes (26): ChatParse, quickDraft(), SEAT_ALIASES, TITLE_WORDS, titleFrom(), SEAT_MODELS, Checker, SEAT_INFO (+18 more)

### Community 7 - "prototype/package.json"
Cohesion: 0.07
Nodes (38): dependencies, @fontsource-variable/inter@^5.3.1, @fontsource-variable/jetbrains-mono@^5.3.1, lucide-react@^1.90.0, react@^19.3.1, react-dom@^19.3.1, @xyflow/react@^13.1.0, description (+30 more)

### Community 8 - "store.tsx"
Cohesion: 0.08
Nodes (36): alerts, chat, fakePlanFor(), liveLogScript, notes, otherTables, seats, table (+28 more)

### Community 9 - "Part A: What we are building"
Cohesion: 0.12
Nodes (16): A10. Usage meters and alerts, A11. Notifications, A12. Git and GitHub, A13. Sleep, lid closed, restarts, A14. Safety rules (non-negotiable), A15. How it's built, A1. The idea in one paragraph, A2. Goals for v1 (+8 more)

### Community 10 - "vitest"
Cohesion: 0.09
Nodes (31): better-sqlite3, vitest, app, db, headers, token, openDb(), loadMigrations() (+23 more)

### Community 11 - "schemas.ts"
Cohesion: 0.11
Nodes (23): ChairContext, acceptance, checkFill(), checkPlan(), checkSchema, describeIssues(), extractJson(), fillSchema (+15 more)

### Community 12 - "which.ts"
Cohesion: 0.06
Nodes (48): CommandResult, installIfNeeded(), MAX_CHECK_OUTPUT, runShell(), tailOf(), realGh(), shutdown(), findClaude() (+40 more)

### Community 13 - "starter.ts"
Cohesion: 0.12
Nodes (7): settle(), waitFor(), settle(), StartOptions, CheckHooks, LimitGate, RunInfo

### Community 14 - "compilerOptions"
Cohesion: 0.07
Nodes (26): compilerOptions, noEmit, outDir, rootDir, sourceMap, exclude, extends, include (+18 more)

### Community 15 - "prototype/src/components/Dialogs.tsx"
Cohesion: 0.36
Nodes (9): HelpDialog(), NewTaskDialog(), reset(), submit(), Row(), SettingsDialog(), seg(), Dialog() (+1 more)

### Community 16 - "routing/router.ts"
Cohesion: 0.08
Nodes (41): ask(), AUTO_EFFORTS, Candidate, candidates(), checkEffortFor(), choose(), CLOSENESS, closeness() (+33 more)

### Community 17 - "TaskInfo"
Cohesion: 0.15
Nodes (18): runsApi(), CheckLoop, say(), stopped(), say(), say(), say(), conflictFeedback() (+10 more)

### Community 18 - "web/src/components/ActionCard.tsx"
Cohesion: 0.20
Nodes (21): ActionCard(), ApprovalCard(), Card(), CheckingNote(), DoneCard(), FailedCard(), highestUse(), LimitCard() (+13 more)

### Community 19 - "check.test.ts"
Cohesion: 0.09
Nodes (19): app, bus, checks, ciRuns, dataDir, db, fakeGh(), fixtures (+11 more)

### Community 20 - "db/runs.ts"
Cohesion: 0.14
Nodes (22): id, MAX_NOTE, noteBody, notesApi(), addNote(), asSeat(), deleteNote(), listNotes() (+14 more)

### Community 21 - "ref_react"
Cohesion: 0.14
Nodes (17): buildTaskFlow(), add(), handlePositions(), labelBgStyle, labelStyle, place(), StepData, StepFields (+9 more)

### Community 22 - "api/tasks.ts"
Cohesion: 0.10
Nodes (22): acceptance, createBody, dependsOn, details, firstIssue(), HEARTBEAT_MS, id, NO_RUNS (+14 more)

### Community 23 - "server/index.ts"
Cohesion: 0.05
Nodes (43): @hono/node-server@^2.1.11, @hono/node-server, claudeLimits(), DEMO_PARTS, DEMO_PORT, DEMO_TABLE, demoAgyUsage(), demoChairCall() (+35 more)

### Community 24 - "prototype/src/components/Middle.tsx"
Cohesion: 0.18
Nodes (24): App(), MobileTab, Shell(), ChatBar(), Toasts(), DrawerTab, kindColor, LiveLog() (+16 more)

### Community 25 - "prototype/src/components/flow/buildFlow.ts"
Cohesion: 0.15
Nodes (17): buildPlanFlow(), buildTaskFlow(), add(), handlePositions(), place(), stateWord(), StepData, StepFields (+9 more)

### Community 26 - "ref_node_path"
Cohesion: 0.06
Nodes (28): children, env, root, token, app, db, fakeCheck, headers (+20 more)

### Community 27 - "useStore"
Cohesion: 0.32
Nodes (19): ActionCard(), ApprovalCard(), DoneCard(), FailedCard(), HandoffCard(), HandsOnCard(), LimitCard(), ReviewCard() (+11 more)

### Community 28 - "prototype/src/components/ui.tsx"
Cohesion: 0.15
Nodes (16): mentions, subline(), TaskCard(), TaskList(), GithubMark(), Meter(), Size, Variant (+8 more)

### Community 29 - "plans.ts"
Cohesion: 0.13
Nodes (23): approveBody, chatApi(), chatBody, fillBody, firstIssue(), id, createPlan(), getPlan() (+15 more)

### Community 30 - "chair.test.ts"
Cohesion: 0.10
Nodes (15): app, askGoal(), bus, chair, dataDir, db, dispatcher, fixtures (+7 more)

### Community 31 - "manager.ts"
Cohesion: 0.07
Nodes (26): addRunError(), addRunEvent(), runBaseSha(), setRunChanges(), setRunModel(), setRunPid(), setRunWorktree(), setTaskWorktree() (+18 more)

### Community 32 - "usage/limits.ts"
Cohesion: 0.15
Nodes (21): activeAlerts(), addAlert(), AlertRow, cleanLevels(), DEFAULT_ALERT_LEVELS, DEFAULT_STOP_AT, dismissAlert(), dismissOutAlerts() (+13 more)

### Community 33 - "manager.test.ts"
Cohesion: 0.10
Nodes (18): logText(), listRunEvents(), agyFixture, bus, codexFixture, dataDir, db, events() (+10 more)

### Community 34 - "cx"
Cohesion: 0.09
Nodes (35): EFFORT_NAMES, modelLabel(), ROUTING_MODE_NAMES, RunEvent, RunStatus, TokenUsage, seg(), LiveLog() (+27 more)

### Community 35 - "devDependencies"
Cohesion: 0.11
Nodes (18): devDependencies, @tailwindcss/vite@^4.3.5, tsx@^4.23.15, @types/better-sqlite3@^9.6.0, @types/react@^19.3.3, @types/react-dom@^19.3.0, typescript@^6.0.3, vite@^8.4.2 (+10 more)

### Community 36 - "app.ts"
Cohesion: 0.07
Nodes (39): id, issuesApi(), app, bus, db, headers, notifier, posted (+31 more)

### Community 37 - "compilerOptions"
Cohesion: 0.12
Nodes (16): compilerOptions, isolatedModules, jsx, lib, module, moduleResolution, noEmit, noFallthroughCasesInSwitch (+8 more)

### Community 38 - "outcomes.ts"
Cohesion: 0.15
Nodes (19): routingApi(), exportOutcomes(), Joined, num(), OUTCOME_RESULTS, outcomeCounts(), OutcomeExport, OutcomeResult (+11 more)

### Community 39 - "web/src/components/RightPanel.tsx"
Cohesion: 0.23
Nodes (14): UsageWindow, agentsText(), Alerts(), LimitRow(), Notes(), RETURN_TIMES, RightPanel(), SeatCard() (+6 more)

### Community 40 - "SeatId"
Cohesion: 0.19
Nodes (8): getTable(), getTask(), checkStart(), RunError, LimitService, LimitWait, whenText(), SeatId

### Community 41 - "web/src/components/Dialogs.tsx"
Cohesion: 0.19
Nodes (26): @tanstack/react-query, api, IssuesSyncRow(), LIMIT_HINTS, NewTaskBody(), Row(), Segmented(), SettingsBody() (+18 more)

### Community 42 - "compilerOptions"
Cohesion: 0.12
Nodes (16): compilerOptions, allowImportingTsExtensions, isolatedModules, jsx, lib, module, moduleResolution, noEmit (+8 more)

### Community 43 - "dependencies"
Cohesion: 0.12
Nodes (16): dependencies, better-sqlite3@^13.2.0, @fontsource-variable/inter@^5.3.1, @fontsource-variable/jetbrains-mono@^5.3.1, hono@^5.0.0, lucide-react@^1.90.0, react@^19.3.1, react-dom@^19.3.1 (+8 more)

### Community 44 - "api/tables.ts"
Cohesion: 0.14
Nodes (14): ApiDeps, cloneBody, connect(), connectBody, firstIssue(), folderPath, modelName, tablesApi() (+6 more)

### Community 45 - "notes.test.ts"
Cohesion: 0.20
Nodes (8): app, bus, db, fakeCheck, folder, headers, root, token

### Community 46 - "claude.ts"
Cohesion: 0.14
Nodes (29): FIXED_PROMPT, AGY_SETTINGS_FILE, agyArgs(), agyModelFlags(), agyPermissions(), agySettings(), escapeRegex(), findAgy() (+21 more)

### Community 47 - "chair.ts"
Cohesion: 0.15
Nodes (14): assignableSeats(), ChairOptions, enabledSeats(), Retry, seatPassRates(), classifyTask(), guessDifficulty(), guessKind() (+6 more)

### Community 48 - "code-map.yml"
Cohesion: 0.08
Nodes (23): concurrency, cancel-in-progress, group, jobs, rebuild, name, on, push (+15 more)

### Community 49 - "Welcome.tsx"
Cohesion: 0.15
Nodes (16): CHAIR_DEFAULTS, CHAIR_SEATS, ChairSeat, SeatConfig, ChairStep(), ConnectedTable(), ConnectStep(), handle() (+8 more)

### Community 50 - "package.json"
Cohesion: 0.14
Nodes (13): bugs, url, description, tailwindcss@^4.3.5, engines, node, homepage, tailwindcss (+5 more)

### Community 51 - "EventBus"
Cohesion: 0.08
Nodes (22): hono, body, powerApi(), app, bus, db, fakeCheck, headers (+14 more)

### Community 52 - "redactSecrets"
Cohesion: 0.05
Nodes (52): cwd, fixtures, root, setup(), CHAIR_PROMPT, ChairAnswer, ChairCallInput, claudeChairCall() (+44 more)

### Community 53 - "components/Workflow.tsx"
Cohesion: 0.12
Nodes (19): PlanTask, AnyNode, FitOnCountChange(), nodeTypes, PreviewNode, PreviewNodeData, Props, TaskNode (+11 more)

### Community 54 - "limit-rules.ts"
Cohesion: 0.19
Nodes (12): SavedOut, DueAlert, dueAlerts(), isLimitText(), limitResetFromText(), pickMoveSeat(), seatOut(), none (+4 more)

### Community 55 - "worktrees.ts"
Cohesion: 0.14
Nodes (30): mergeBaseIntoBranch(), cloneRepo(), git(), gitBinary(), GitError, githubRepoFromRemote(), initRepo(), inspectFolder() (+22 more)

### Community 56 - "prompts.ts"
Cohesion: 0.34
Nodes (13): checkPrompt(), fillPrompt(), finish(), HOW_TO_PLAN, notesSection(), planPrompt(), projectSection(), retrySection() (+5 more)

### Community 57 - "qr.ts"
Cohesion: 0.12
Nodes (22): addEccAndInterleave(), alignmentPositions(), applyMask(), BLOCKS_M, dataCodewords(), drawCodewords(), drawFinder(), drawFormatBits() (+14 more)

### Community 58 - "Checklist.tsx"
Cohesion: 0.21
Nodes (11): CHECK_IDS, CheckId, CheckItem, CheckStatus, Checklist(), CheckRow(), ChecksState, CopyButton() (+3 more)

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
Cohesion: 0.29
Nodes (6): Layout of the code, Roundtable prototype, Run it, States to try, The seam (where the real backend plugs in), What's fake, and where it lives

### Community 64 - "resume.ts"
Cohesion: 0.31
Nodes (8): resumeStreak(), MAX_RESUMES, ResumeDecision, resumeDecision(), ResumeInput, ResumeReason, base, WAKE_WINDOW_MS

### Community 66 - "CLAUDE.md"
Cohesion: 0.33
Nodes (5): Code map (read this first), Commands (once Step 1 exists), How we work, Rules, What this is

### Community 67 - "db/tables.ts"
Cohesion: 0.10
Nodes (28): AUTOMATIC_SEATS_SQL, asLimitRule(), findByPath(), isChair(), SeatRow, seatsFor(), TableRow, toInfo() (+20 more)

### Community 68 - "TableInfo"
Cohesion: 0.20
Nodes (7): Chair, ChairError, noPins(), addMessage(), routePlan(), ChatMessage, TableInfo

### Community 69 - "PlanReview.tsx"
Cohesion: 0.14
Nodes (15): DIFFICULTIES, KIND_NAMES, TASK_KINDS, FillTask, DIFFICULTY_NAMES, EditTask, fromEdit(), lines() (+7 more)

### Community 70 - "dispatcher.ts"
Cohesion: 0.21
Nodes (4): Dispatcher, readyToStart(), listTables(), Starter

### Community 71 - "allowScripts"
Cohesion: 0.67
Nodes (3): allowScripts, better-sqlite3, esbuild@0.28.2

### Community 72 - "repository"
Cohesion: 0.67
Nodes (3): repository, type, url

### Community 73 - "notifier.ts"
Cohesion: 0.11
Nodes (24): body, notifyApi(), cleanServer(), DEFAULT_NTFY_SERVER, defaults(), getNotifySettings(), newTopic(), NotifyPatch (+16 more)

### Community 74 - "claude-bridge.ts"
Cohesion: 0.16
Nodes (10): BRIDGE_SCRIPT, BridgeError, BridgeOptions, ClaudeBridge, claudeSettingsPath(), q(), State, StatusLine (+2 more)

### Community 75 - "task-files.ts"
Cohesion: 0.17
Nodes (14): latestNotes(), RT_DIR, buildContext(), parsePorcelainZ(), touchedFiles(), WAITING_TO_MERGE, INTERRUPTED_TEXT, BusyTask (+6 more)

### Community 77 - "Part B: Step-by-step build guide"
Cohesion: 0.11
Nodes (18): How to work through this (and save usage), Part B: Step-by-step build guide, Step 0. Your computer (once, about 15 minutes), Step 10. Usage meters, alerts, limit fallback ✅ done, Step 11. Phone notifications ✅ done, Step 12. GitHub Issues sync ✅ done, Step 13. Sleep, wake, and restarts ✅ done, Step 14. Polish and first impression ✅ done (+10 more)

### Community 78 - "api/usage.ts"
Cohesion: 0.17
Nodes (12): firstIssue(), id, levels, limitBody, moveBody, seat, settingsBody, usageApi() (+4 more)

### Community 79 - "Roundtable"
Cohesion: 0.22
Nodes (9): Demo mode, FAQ, For developers, Install (about 5 minutes, Windows), Roundtable, Safety, Settings worth knowing, The seats (+1 more)

### Community 80 - "service.ts"
Cohesion: 0.23
Nodes (8): runsToday(), codexSessionsDir(), findCodexRollout(), readCodexTokenLines(), subdirs(), STOP_AT, UsageOptions, SEAT_IDS

### Community 81 - "UsageService"
Cohesion: 0.32
Nodes (3): rereset(), UsageService, SeatUsage

### Community 82 - "git/issues.ts"
Cohesion: 0.10
Nodes (19): updateTable(), setDeps(), updateTask(), issueBody(), IssueSync, IssueSyncOptions, Json, LABEL_COLORS (+11 more)

### Community 83 - "api/runs.ts"
Cohesion: 0.18
Nodes (10): zod@^4.6.7, zod, after, feedbackBody, id, startBody, RunEventsResponse, StartTaskResponse (+2 more)

### Community 84 - "Routing data: what Roundtable records, and how to use it"
Cohesion: 0.29
Nodes (6): Getting the data, How the router uses it, One row, Results, Routing data: what Roundtable records, and how to use it, Training your own model later

### Community 85 - "readings.ts"
Cohesion: 0.24
Nodes (18): agyUsage(), fullest(), Bucket, clampPct(), claudeStatusUsage(), one(), claudeUsage(), one() (+10 more)

### Community 86 - "agents-md.ts"
Cohesion: 0.47
Nodes (5): AGENTS_FILE, AgentsResult, agentsSection(), mergeAgents(), writeAgents()

### Community 87 - ".askChair"
Cohesion: 0.40
Nodes (3): CheckRequest, Checked, CheckVerdict

### Community 88 - "Roundtable: the plan"
Cohesion: 0.33
Nodes (3): Part C: Later, Part D: Open questions (fill in during the build), Roundtable: the plan

## Knowledge Gaps
- **7 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `TaskInfo` connect `TaskInfo` to `shared/types.ts`, `check.ts`, `TablePage.tsx`, `web/src/components/Middle.tsx`, `web/src/components/ui.tsx`, `web/src/components/TaskDrawer.tsx`, `vitest`, `schemas.ts`, `starter.ts`, `web/src/components/ActionCard.tsx`, `check.test.ts`, `ref_react`, `api/tasks.ts`, `plans.ts`, `chair.test.ts`, `manager.ts`, `manager.test.ts`, `app.ts`, `web/src/components/RightPanel.tsx`, `SeatId`, `web/src/components/Dialogs.tsx`, `chair.ts`, `EventBus`, `components/Workflow.tsx`, `worktrees.ts`, `prompts.ts`, `db/tables.ts`, `TableInfo`, `PlanReview.tsx`, `dispatcher.ts`, `notifier.ts`, `task-files.ts`, `api/usage.ts`, `git/issues.ts`, `api/runs.ts`?**
  _High betweenness centrality (0.049) - this node is a cross-community bridge._
- **Should `shared/types.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.0846774193548387 - nodes in this community are weakly interconnected._
- **Why does `SeatId` connect `SeatId` to `shared/types.ts`, `web/src/components/Middle.tsx`, `web/src/components/ui.tsx`, `web/src/components/TaskDrawer.tsx`, `schemas.ts`, `starter.ts`, `routing/router.ts`, `web/src/components/ActionCard.tsx`, `db/runs.ts`, `server/index.ts`, `plans.ts`, `manager.ts`, `usage/limits.ts`, `cx`, `outcomes.ts`, `web/src/components/RightPanel.tsx`, `web/src/components/Dialogs.tsx`, `chair.ts`, `limit-rules.ts`, `prompts.ts`, `db/tables.ts`, `TableInfo`, `PlanReview.tsx`, `task-files.ts`, `api/usage.ts`, `service.ts`, `UsageService`, `git/issues.ts`?**
  _High betweenness centrality (0.045) - this node is a cross-community bridge._
- **Should `check.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.0990990990990991 - nodes in this community are weakly interconnected._
- **Why does `TableInfo` connect `TableInfo` to `shared/types.ts`, `check.ts`, `TablePage.tsx`, `web/src/components/Middle.tsx`, `web/src/components/ui.tsx`, `web/src/components/TaskDrawer.tsx`, `vitest`, `schemas.ts`, `TaskInfo`, `web/src/components/ActionCard.tsx`, `ref_node_path`, `cx`, `app.ts`, `outcomes.ts`, `web/src/components/RightPanel.tsx`, `web/src/components/Dialogs.tsx`, `chair.ts`, `Welcome.tsx`, `worktrees.ts`, `prompts.ts`, `db/tables.ts`, `PlanReview.tsx`, `task-files.ts`, `git/issues.ts`, `agents-md.ts`, `.askChair`?**
  _High betweenness centrality (0.030) - this node is a cross-community bridge._
- **Should `TablePage.tsx` be split into smaller, more focused modules?**
  _Cohesion score 0.08176100628930817 - nodes in this community are weakly interconnected._
- **Should `web/src/components/Middle.tsx` be split into smaller, more focused modules?**
  _Cohesion score 0.13978494623655913 - nodes in this community are weakly interconnected._