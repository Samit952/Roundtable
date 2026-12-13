# Graph Report - Roundtable  (2026-12-13)

## Corpus Check
- 217 files · ~178,404 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 7 file(s) not represented in the graph (top: (none) 3, .jsonl 3, .zip 1)

## Summary
- 2193 nodes · 6778 edges · 91 communities (83 shown, 8 thin omitted)
- Extraction: 98% EXTRACTED · 2% INFERRED · 0% AMBIGUOUS · INFERRED: 163 edges (avg confidence: 0.85)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `d5528c1c`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- checks.ts
- shared/types.ts
- github.ts
- TablePage.tsx
- web/src/components/ChatBar.tsx
- web/src/components/ui.tsx
- web/src/components/TaskDrawer.tsx
- prototype/package.json
- store.tsx
- Part A: What we are building
- vitest
- schemas.ts
- detect.ts
- which.ts
- compilerOptions
- ref_react
- routing/router.ts
- TaskInfo
- web/src/components/ActionCard.tsx
- check.test.ts
- db/runs.ts
- web/src/components/flow/buildFlow.ts
- db/tasks.ts
- server/index.ts
- prototype/src/components/Middle.tsx
- prototype/src/components/flow/buildFlow.ts
- tables.test.ts
- useStore
- prototype/src/components/ui.tsx
- plans.ts
- chair.test.ts
- RunManager
- usage/limits.ts
- manager.test.ts
- web/src/components/Middle.tsx
- devDependencies
- app.ts
- compilerOptions
- routing/context.ts
- web/src/components/RightPanel.tsx
- SeatId
- web/src/components/Dialogs.tsx
- compilerOptions
- dependencies
- api/tables.ts
- runner.ts
- manager.ts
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
- .check
- Code map (Graphify)
- scripts
- eslint.config.js
- AGENTS.md
- Roundtable prototype
- resume.ts
- graphify-setup.sh
- CLAUDE.md
- SEAT_INFO
- Chair
- PlanReview.tsx
- getTask
- allowScripts
- repository
- notifier.ts
- api/usage.test.ts
- AgyStreamParser
- TableInfo
- Part B: Step-by-step build guide
- WakeDetector
- Roundtable
- web/vite.config.ts
- UsageService
- db/tables.ts
- shutdown
- Routing data: what Roundtable records, and how to use it
- readings.ts
- fake-claude.mjs
- check.ts
- Roundtable: the plan
- vite@^8.4.2
- agy-stream.test.ts

## God Nodes (most connected - your core abstractions)
1. `SeatId` - 60 edges
2. `TaskInfo` - 55 edges
3. `TableInfo` - 54 edges
4. `redactSecrets()` - 52 edges
5. `cx()` - 51 edges
6. `vitest` - 49 edges
7. `RunManager` - 49 edges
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

## Communities (91 total, 8 thin omitted)

### Community 0 - "checks.ts"
Cohesion: 0.23
Nodes (9): CheckRow, createCheck(), getCheck(), listChecks(), parseList(), pendingFeedback(), toCheck(), Checker (+1 more)

### Community 1 - "shared/types.ts"
Cohesion: 0.08
Nodes (35): after, feedbackBody, id, startBody, SeatModels, ApiError, ApprovePlanRequest, ChatRequest (+27 more)

### Community 2 - "github.ts"
Cohesion: 0.12
Nodes (25): say(), baseRef(), bodyFile(), branchDiff(), CiState, ciState(), commitsAheadOf(), DIFF_PER_FILE (+17 more)

### Community 3 - "TablePage.tsx"
Cohesion: 0.09
Nodes (36): App(), Session, useChat(), HelpDialog(), NewTaskDialog(), SettingsDialog(), Mark(), readTheme() (+28 more)

### Community 4 - "web/src/components/ChatBar.tsx"
Cohesion: 0.22
Nodes (15): parseChat(), refresh(), useApprovePlan(), useCancelPlan(), useFill(), useSendChat(), ChatBar(), ChatBarReady() (+7 more)

### Community 5 - "web/src/components/ui.tsx"
Cohesion: 0.16
Nodes (17): Props, subline(), TaskCard(), SeatBadge(), Size, Variant, variants, PreviewNodeView() (+9 more)

### Community 6 - "web/src/components/TaskDrawer.tsx"
Cohesion: 0.09
Nodes (32): EFFORT_NAMES, RunStatus, TASK_TRANSITIONS, TokenUsage, formatTime(), queuedText(), roundText(), StateChip() (+24 more)

### Community 7 - "prototype/package.json"
Cohesion: 0.07
Nodes (38): dependencies, @fontsource-variable/inter@^5.3.1, @fontsource-variable/jetbrains-mono@^5.3.1, lucide-react@^1.90.0, react@^19.3.1, react-dom@^19.3.1, @xyflow/react@^13.1.0, description (+30 more)

### Community 8 - "store.tsx"
Cohesion: 0.08
Nodes (33): alerts, chat, fakePlanFor(), liveLogScript, notes, otherTables, seats, table (+25 more)

### Community 9 - "Part A: What we are building"
Cohesion: 0.12
Nodes (16): A10. Usage meters and alerts, A11. Notifications, A12. Git and GitHub, A13. Sleep, lid closed, restarts, A14. Safety rules (non-negotiable), A15. How it's built, A1. The idea in one paragraph, A2. Goals for v1 (+8 more)

### Community 10 - "vitest"
Cohesion: 0.10
Nodes (23): better-sqlite3, vitest, openDb(), loadMigrations(), migrate(), Migration, A15_TABLES, runsToday() (+15 more)

### Community 11 - "schemas.ts"
Cohesion: 0.11
Nodes (23): readyToStart(), ChairContext, acceptance, checkFill(), checkPlan(), checkSchema, describeIssues(), extractJson() (+15 more)

### Community 12 - "detect.ts"
Cohesion: 0.11
Nodes (22): CheckDef, CHECKS, COMMAND_FIXES, detectAgy(), detectClaude(), detectCodex(), detectGh(), detectGit() (+14 more)

### Community 13 - "which.ts"
Cohesion: 0.15
Nodes (25): CommandResult, installIfNeeded(), MAX_CHECK_OUTPUT, runShell(), tailOf(), realGh(), spawnAgy(), systemProbe() (+17 more)

### Community 14 - "compilerOptions"
Cohesion: 0.07
Nodes (26): compilerOptions, noEmit, outDir, rootDir, sourceMap, exclude, extends, include (+18 more)

### Community 15 - "ref_react"
Cohesion: 0.15
Nodes (18): App(), MobileTab, Shell(), HelpDialog(), NewTaskDialog(), reset(), submit(), Row() (+10 more)

### Community 16 - "routing/router.ts"
Cohesion: 0.05
Nodes (58): routingApi(), ask(), exportOutcomes(), Joined, num(), OUTCOME_RESULTS, OutcomeExport, OutcomeResult (+50 more)

### Community 17 - "TaskInfo"
Cohesion: 0.21
Nodes (8): CheckLoop, say(), conflictFeedback(), settle(), taskWorktree(), GhRunner, mergeBaseIntoBranch(), TaskInfo

### Community 18 - "web/src/components/ActionCard.tsx"
Cohesion: 0.19
Nodes (24): ActionCard(), ApprovalCard(), Card(), CheckingNote(), DoneCard(), FailedCard(), highestUse(), LimitCard() (+16 more)

### Community 19 - "check.test.ts"
Cohesion: 0.09
Nodes (19): app, bus, checks, ciRuns, dataDir, db, fakeGh(), fixtures (+11 more)

### Community 20 - "db/runs.ts"
Cohesion: 0.07
Nodes (41): id, MAX_NOTE, noteBody, notesApi(), app, bus, db, fakeCheck (+33 more)

### Community 21 - "web/src/components/flow/buildFlow.ts"
Cohesion: 0.12
Nodes (19): PlanTask, STATE_LABELS, buildTaskFlow(), add(), handlePositions(), labelBgStyle, labelStyle, place() (+11 more)

### Community 22 - "db/tasks.ts"
Cohesion: 0.08
Nodes (35): acceptance, createBody, dependsOn, details, firstIssue(), HEARTBEAT_MS, id, NO_RUNS (+27 more)

### Community 23 - "server/index.ts"
Cohesion: 0.05
Nodes (54): app, db, headers, token, setup(), createRun(), endRun(), setRunSession() (+46 more)

### Community 24 - "prototype/src/components/Middle.tsx"
Cohesion: 0.25
Nodes (15): ChatBar(), DrawerTab, kindColor, LiveLog(), TaskHeader(), DiffBar(), tabs, TaskDrawer() (+7 more)

### Community 25 - "prototype/src/components/flow/buildFlow.ts"
Cohesion: 0.13
Nodes (21): buildPlanFlow(), buildTaskFlow(), add(), handlePositions(), place(), stateWord(), StepData, StepFields (+13 more)

### Community 26 - "tables.test.ts"
Cohesion: 0.17
Nodes (9): app, db, fakeCheck, headers, root, token, CheckItem, ConnectResponse (+1 more)

### Community 27 - "useStore"
Cohesion: 0.32
Nodes (19): ActionCard(), ApprovalCard(), DoneCard(), FailedCard(), HandoffCard(), HandsOnCard(), LimitCard(), ReviewCard() (+11 more)

### Community 28 - "prototype/src/components/ui.tsx"
Cohesion: 0.16
Nodes (15): mentions, subline(), TaskCard(), TaskList(), GithubMark(), Meter(), Size, Variant (+7 more)

### Community 29 - "plans.ts"
Cohesion: 0.13
Nodes (19): approveBody, chatBody, fillBody, firstIssue(), id, latestMessages(), MessageRow, parseDraft() (+11 more)

### Community 30 - "chair.test.ts"
Cohesion: 0.10
Nodes (17): app, askGoal(), bus, chair, dataDir, db, dispatcher, fixtures (+9 more)

### Community 31 - "RunManager"
Cohesion: 0.09
Nodes (13): addRunError(), setRunModel(), setRunPid(), setRunWorktree(), setTaskWorktree(), installed(), RunPick, fallbackNote() (+5 more)

### Community 32 - "usage/limits.ts"
Cohesion: 0.14
Nodes (21): activeAlerts(), addAlert(), AlertRow, cleanLevels(), DEFAULT_ALERT_LEVELS, DEFAULT_STOP_AT, dismissAlert(), dismissOutAlerts() (+13 more)

### Community 33 - "manager.test.ts"
Cohesion: 0.10
Nodes (19): logText(), listRunEvents(), agyFixture, bus, codexFixture, dataDir, db, events() (+11 more)

### Community 34 - "web/src/components/Middle.tsx"
Cohesion: 0.12
Nodes (28): buildPlanFlow(), depthOf(), StepFlow(), LiveLog(), Middle(), Overview(), PlanHeader(), Props (+20 more)

### Community 35 - "devDependencies"
Cohesion: 0.10
Nodes (20): devDependencies, eslint@^10.16.0, tailwindcss@^4.3.5, @tailwindcss/vite@^4.3.5, @types/better-sqlite3@^9.6.0, @types/node@^26.6.11, @types/react@^19.3.3, @types/react-dom@^19.3.0 (+12 more)

### Community 36 - "app.ts"
Cohesion: 0.05
Nodes (52): hono, children, env, root, token, id, issuesApi(), app (+44 more)

### Community 37 - "compilerOptions"
Cohesion: 0.12
Nodes (16): compilerOptions, isolatedModules, jsx, lib, module, moduleResolution, noEmit, noFallthroughCasesInSwitch (+8 more)

### Community 38 - "routing/context.ts"
Cohesion: 0.50
Nodes (7): outcomeCounts(), routeContext(), seatLoad(), usagePercents(), RouteContext, highestUse(), isSeatId()

### Community 39 - "web/src/components/RightPanel.tsx"
Cohesion: 0.25
Nodes (13): agentsText(), Alerts(), LimitRow(), Notes(), RETURN_TIMES, RightPanel(), SeatCard(), Seats() (+5 more)

### Community 40 - "SeatId"
Cohesion: 0.26
Nodes (5): server, LimitService, whenText(), SeatId, SeatOut

### Community 41 - "web/src/components/Dialogs.tsx"
Cohesion: 0.10
Nodes (39): @tanstack/react-query, modelLabel(), QUALITY_FLOOR, ROUTING_MODE_NAMES, RoutingMode, UpdateTableRequest, api, IssuesSyncRow() (+31 more)

### Community 42 - "compilerOptions"
Cohesion: 0.12
Nodes (16): compilerOptions, allowImportingTsExtensions, isolatedModules, jsx, lib, module, moduleResolution, noEmit (+8 more)

### Community 43 - "dependencies"
Cohesion: 0.10
Nodes (20): dependencies, better-sqlite3@^13.2.0, @fontsource-variable/inter@^5.3.1, @fontsource-variable/jetbrains-mono@^5.3.1, hono@^5.0.0, @hono/node-server@^2.1.11, lucide-react@^1.90.0, react@^19.3.1 (+12 more)

### Community 44 - "api/tables.ts"
Cohesion: 0.12
Nodes (24): ApiDeps, cloneBody, connect(), connectBody, firstIssue(), folderPath, modelName, tablesApi() (+16 more)

### Community 45 - "runner.ts"
Cohesion: 0.12
Nodes (20): cwd, fixtures, root, setup(), CHAIR_PROMPT, ChairAnswer, ChairCallInput, claudeChairCall() (+12 more)

### Community 46 - "manager.ts"
Cohesion: 0.13
Nodes (32): Active, AfterRun, Interruption, LimitHook, RecoveredRun, Resumer, RunArgs, INTERRUPTED_TEXT (+24 more)

### Community 47 - "chair.ts"
Cohesion: 0.13
Nodes (15): assignableSeats(), ChairOptions, enabledSeats(), noPins(), ChairCall, seatPassRates(), classifyTask(), guessDifficulty() (+7 more)

### Community 48 - "code-map.yml"
Cohesion: 0.08
Nodes (23): concurrency, cancel-in-progress, group, jobs, rebuild, name, on, push (+15 more)

### Community 49 - "Welcome.tsx"
Cohesion: 0.11
Nodes (22): CHAIR_DEFAULTS, ChairSeat, CheckId, CheckStatus, Checklist(), CheckRow(), ChecksState, CopyButton() (+14 more)

### Community 50 - "package.json"
Cohesion: 0.14
Nodes (13): bugs, url, description, tsx@^4.23.15, engines, node, homepage, license (+5 more)

### Community 51 - "EventBus"
Cohesion: 0.09
Nodes (17): body, powerApi(), EventBus, encodeCommand(), getKeepAwake(), HelperCommand, helperCommand(), KeepAwake (+9 more)

### Community 52 - "redactSecrets"
Cohesion: 0.10
Nodes (27): readCodexJson(), SeatParser, Json, ClaudeResult, ClaudeStreamParser, clip(), extractForTheTeam(), isObj() (+19 more)

### Community 53 - "components/Workflow.tsx"
Cohesion: 0.13
Nodes (18): AnyNode, FitOnCountChange(), nodeTypes, PreviewNode, PreviewNodeData, Props, TaskNode, TaskNodeData (+10 more)

### Community 54 - "limit-rules.ts"
Cohesion: 0.17
Nodes (13): SavedOut, DueAlert, dueAlerts(), isLimitText(), limitResetFromText(), pickMoveSeat(), seatOut(), none (+5 more)

### Community 55 - "worktrees.ts"
Cohesion: 0.17
Nodes (23): runBaseSha(), git(), branchName(), changedFiles(), commitLeftovers(), CommitResult, commitsAhead(), excludeRoundtableDir() (+15 more)

### Community 56 - "prompts.ts"
Cohesion: 0.24
Nodes (16): checkPrompt(), fillPrompt(), finish(), HOW_TO_PLAN, notesSection(), planPrompt(), projectSection(), retrySection() (+8 more)

### Community 57 - "qr.ts"
Cohesion: 0.11
Nodes (23): addEccAndInterleave(), alignmentPositions(), applyMask(), BLOCKS_M, dataCodewords(), drawCodewords(), drawFinder(), drawFormatBits() (+15 more)

### Community 58 - ".check"
Cohesion: 0.18
Nodes (9): say(), stopped(), say(), say(), prBody(), setVerdict(), addRunEvent(), moveTaskIf() (+1 more)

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

### Community 67 - "SEAT_INFO"
Cohesion: 0.16
Nodes (11): ChatParse, quickDraft(), SEAT_ALIASES, TITLE_WORDS, titleFrom(), SEAT_INFO, SeatConfig, Props (+3 more)

### Community 68 - "Chair"
Cohesion: 0.20
Nodes (10): chatApi(), Chair, ChairError, Checked, addMessage(), createPlan(), getPlan(), movePlan() (+2 more)

### Community 69 - "PlanReview.tsx"
Cohesion: 0.14
Nodes (15): DIFFICULTIES, KIND_NAMES, TASK_KINDS, FillTask, DIFFICULTY_NAMES, EditTask, fromEdit(), lines() (+7 more)

### Community 70 - "getTask"
Cohesion: 0.28
Nodes (5): runsApi(), getTask(), checkStart(), RunError, Starter

### Community 71 - "allowScripts"
Cohesion: 0.67
Nodes (3): allowScripts, better-sqlite3, esbuild@0.28.2

### Community 72 - "repository"
Cohesion: 0.67
Nodes (3): repository, type, url

### Community 73 - "notifier.ts"
Cohesion: 0.10
Nodes (28): body, notifyApi(), cleanServer(), DEFAULT_NTFY_SERVER, defaults(), getNotifySettings(), newTopic(), NotifyPatch (+20 more)

### Community 74 - "api/usage.test.ts"
Cohesion: 0.07
Nodes (31): firstIssue(), id, levels, limitBody, moveBody, seat, settingsBody, app (+23 more)

### Community 75 - "AgyStreamParser"
Cohesion: 0.29
Nodes (5): AgyStreamParser, isObj(), num(), shortPath(), parseAll()

### Community 77 - "Part B: Step-by-step build guide"
Cohesion: 0.11
Nodes (18): How to work through this (and save usage), Part B: Step-by-step build guide, Step 0. Your computer (once, about 15 minutes), Step 10. Usage meters, alerts, limit fallback ✅ done, Step 11. Phone notifications ✅ done, Step 12. GitHub Issues sync ✅ done, Step 13. Sleep, wake, and restarts ✅ done, Step 14. Polish and first impression ✅ done (+10 more)

### Community 79 - "Roundtable"
Cohesion: 0.22
Nodes (9): Demo mode, FAQ, For developers, Install (about 5 minutes, Windows), Roundtable, Safety, Settings worth knowing, The seats (+1 more)

### Community 81 - "UsageService"
Cohesion: 0.29
Nodes (3): rereset(), UsageService, SeatUsage

### Community 82 - "db/tables.ts"
Cohesion: 0.07
Nodes (40): Dispatcher, latestNotes(), getTable(), isChair(), listTables(), SeatRow, seatsFor(), TableRow (+32 more)

### Community 84 - "Routing data: what Roundtable records, and how to use it"
Cohesion: 0.29
Nodes (6): Getting the data, How the router uses it, One row, Results, Routing data: what Roundtable records, and how to use it, Training your own model later

### Community 85 - "readings.ts"
Cohesion: 0.25
Nodes (17): agyUsage(), fullest(), Bucket, clampPct(), claudeStatusUsage(), one(), claudeUsage(), one() (+9 more)

### Community 87 - "check.ts"
Cohesion: 0.15
Nodes (13): CheckLoopOptions, CONFLICT_FEEDBACK, MAX_CONFLICT_FIXES, POLL_MS, WAIT_FEEDBACK, waitFeedback(), CheckRequest, Retry (+5 more)

### Community 88 - "Roundtable: the plan"
Cohesion: 0.33
Nodes (3): Part C: Later, Part D: Open questions (fill in during the build), Roundtable: the plan

### Community 90 - "agy-stream.test.ts"
Cohesion: 0.12
Nodes (8): RunManagerOptions, agyPermissions(), agySettings(), escapeRegex(), here, recorded, here, recorded

## Knowledge Gaps
- **8 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `TaskInfo` connect `TaskInfo` to `shared/types.ts`, `github.ts`, `TablePage.tsx`, `web/src/components/ui.tsx`, `web/src/components/TaskDrawer.tsx`, `schemas.ts`, `web/src/components/ActionCard.tsx`, `check.test.ts`, `web/src/components/flow/buildFlow.ts`, `db/tasks.ts`, `server/index.ts`, `chair.test.ts`, `RunManager`, `manager.test.ts`, `web/src/components/Middle.tsx`, `app.ts`, `web/src/components/RightPanel.tsx`, `web/src/components/Dialogs.tsx`, `manager.ts`, `chair.ts`, `components/Workflow.tsx`, `prompts.ts`, `.check`, `SEAT_INFO`, `Chair`, `PlanReview.tsx`, `getTask`, `notifier.ts`, `api/usage.test.ts`, `db/tables.ts`, `check.ts`?**
  _High betweenness centrality (0.048) - this node is a cross-community bridge._
- **Should `shared/types.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.07692307692307693 - nodes in this community are weakly interconnected._
- **Why does `SeatId` connect `SeatId` to `shared/types.ts`, `web/src/components/ChatBar.tsx`, `web/src/components/ui.tsx`, `web/src/components/TaskDrawer.tsx`, `vitest`, `schemas.ts`, `routing/router.ts`, `web/src/components/ActionCard.tsx`, `db/runs.ts`, `db/tasks.ts`, `server/index.ts`, `plans.ts`, `RunManager`, `usage/limits.ts`, `app.ts`, `routing/context.ts`, `web/src/components/RightPanel.tsx`, `web/src/components/Dialogs.tsx`, `manager.ts`, `chair.ts`, `limit-rules.ts`, `prompts.ts`, `SEAT_INFO`, `Chair`, `PlanReview.tsx`, `api/usage.test.ts`, `UsageService`, `db/tables.ts`?**
  _High betweenness centrality (0.041) - this node is a cross-community bridge._
- **Should `github.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.1206896551724138 - nodes in this community are weakly interconnected._
- **Why does `vitest` connect `vitest` to `github.ts`, `schemas.ts`, `detect.ts`, `which.ts`, `routing/router.ts`, `check.test.ts`, `db/runs.ts`, `server/index.ts`, `tables.test.ts`, `chair.test.ts`, `manager.test.ts`, `devDependencies`, `app.ts`, `web/src/components/Dialogs.tsx`, `runner.ts`, `manager.ts`, `chair.ts`, `package.json`, `EventBus`, `redactSecrets`, `components/Workflow.tsx`, `limit-rules.ts`, `prompts.ts`, `qr.ts`, `resume.ts`, `SEAT_INFO`, `notifier.ts`, `api/usage.test.ts`, `WakeDetector`, `db/tables.ts`, `readings.ts`, `agy-stream.test.ts`?**
  _High betweenness centrality (0.035) - this node is a cross-community bridge._
- **Should `TablePage.tsx` be split into smaller, more focused modules?**
  _Cohesion score 0.09250693802035152 - nodes in this community are weakly interconnected._
- **Should `web/src/components/TaskDrawer.tsx` be split into smaller, more focused modules?**
  _Cohesion score 0.08943089430894309 - nodes in this community are weakly interconnected._