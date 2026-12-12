# Graph Report - Roundtable  (2026-12-12)

## Corpus Check
- 200 files · ~158,261 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 7 file(s) not represented in the graph (top: (none) 3, .jsonl 3, .zip 1)

## Summary
- 2003 nodes · 6047 edges · 93 communities (82 shown, 11 thin omitted)
- Extraction: 98% EXTRACTED · 2% INFERRED · 0% AMBIGUOUS · INFERRED: 148 edges (avg confidence: 0.85)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `c1c0e0a2`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- checks.ts
- shared/types.ts
- check.ts
- TablePage.tsx
- web/src/components/ChatBar.tsx
- web/src/components/ui.tsx
- web/src/components/TaskDrawer.tsx
- prototype/package.json
- store.tsx
- Part A: What we are building
- web/vite.config.ts
- chair.ts
- detect.ts
- RunError
- compilerOptions
- prototype/src/components/Dialogs.tsx
- which.ts
- TaskInfo
- fake-claude.mjs
- check.test.ts
- db/runs.ts
- web/src/components/flow/buildFlow.ts
- getTable
- server/index.ts
- prototype/src/components/Middle.tsx
- ref_react
- ref_node_path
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
- RunEventData
- web/src/components/RightPanel.tsx
- getTask
- web/src/components/ActionCard.tsx
- compilerOptions
- dependencies
- db/tables.ts
- notes.test.ts
- manager.ts
- SeatId
- code-map.yml
- Welcome.tsx
- package.json
- keep-awake.ts
- claude-stream.ts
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
- db/tasks.ts
- Chair
- Props
- EventBus
- allowScripts
- repository
- notifier.ts
- api/usage.ts
- context.test.ts
- Part B: Step-by-step build guide
- redactSecrets
- Roundtable
- tasks.test.ts
- WakeDetector
- TableInfo
- .runSeat
- api/usage.test.ts
- service.ts
- tablesApi
- runner.ts
- Roundtable: the plan
- shutdown
- RunManagerOptions
- Props
- typescript@^6.0.3

## God Nodes (most connected - your core abstractions)
1. `TaskInfo` - 53 edges
2. `redactSecrets()` - 49 edges
3. `cx()` - 49 edges
4. `SeatId` - 48 edges
5. `TableInfo` - 48 edges
6. `getTask()` - 43 edges
7. `EventBus` - 43 edges
8. `RunManager` - 43 edges
9. `vitest` - 42 edges
10. `getTable()` - 40 edges

## Surprising Connections (you probably didn't know these)
- `A8. The Chair: planning and the check loop` --references--> `assignableSeats()`  [INFERRED]
  PLAN.md → server/chair/chair.ts
- `Step 10. Usage meters, alerts, limit fallback ✅ done` --references--> `LimitService`  [INFERRED]
  PLAN.md → server/usage/limits.ts
- `The seam (where the real backend plugs in)` --references--> `useStore()`  [INFERRED]
  prototype/README.md → prototype/src/state/store.tsx
- `The seam (where the real backend plugs in)` --references--> `useDerived()`  [INFERRED]
  prototype/README.md → prototype/src/state/store.tsx
- `contextMarkdown()` --calls--> `seatLabel()`  [EXTRACTED]
  server/runs/task-files.ts → shared/types.ts

## Import Cycles
- None detected.

## Communities (93 total, 11 thin omitted)

### Community 0 - "checks.ts"
Cohesion: 0.26
Nodes (8): CheckRow, createCheck(), getCheck(), listChecks(), parseList(), pendingFeedback(), toCheck(), CheckInfo

### Community 1 - "shared/types.ts"
Cohesion: 0.08
Nodes (40): after, feedbackBody, id, startBody, AlertsResponse, ApiError, ApprovePlanRequest, ApprovePlanResponse (+32 more)

### Community 2 - "check.ts"
Cohesion: 0.10
Nodes (32): say(), CheckLoopOptions, CONFLICT_FEEDBACK, MAX_CONFLICT_FIXES, POLL_MS, prBody(), WAIT_FEEDBACK, baseRef() (+24 more)

### Community 3 - "TablePage.tsx"
Cohesion: 0.09
Nodes (37): App(), Session, useChat(), Mark(), readTheme(), Shell(), Theme, ThemeButton() (+29 more)

### Community 4 - "web/src/components/ChatBar.tsx"
Cohesion: 0.10
Nodes (28): FillTask, PlanModel, PlanTask, SEAT_INFO, refresh(), useApprovePlan(), useCancelPlan(), useFill() (+20 more)

### Community 5 - "web/src/components/ui.tsx"
Cohesion: 0.14
Nodes (21): roundText(), Props, subline(), TaskCard(), buttonClass(), LinkButton(), SeatBadge(), SeatDot() (+13 more)

### Community 6 - "web/src/components/TaskDrawer.tsx"
Cohesion: 0.10
Nodes (29): TaskState, formatTime(), queuedText(), StateChip(), CHECKER_NAMES, CheckHistory(), message(), verdictText() (+21 more)

### Community 7 - "prototype/package.json"
Cohesion: 0.07
Nodes (38): dependencies, @fontsource-variable/inter@^5.3.1, @fontsource-variable/jetbrains-mono@^5.3.1, lucide-react@^1.90.0, react@^19.3.1, react-dom@^19.3.1, @xyflow/react@^13.1.0, description (+30 more)

### Community 8 - "store.tsx"
Cohesion: 0.08
Nodes (34): alerts, chat, fakePlanFor(), liveLogScript, notes, otherTables, seats, table (+26 more)

### Community 9 - "Part A: What we are building"
Cohesion: 0.12
Nodes (16): A10. Usage meters and alerts, A11. Notifications, A12. Git and GitHub, A13. Sleep, lid closed, restarts, A14. Safety rules (non-negotiable), A15. How it's built, A1. The idea in one paragraph, A2. Goals for v1 (+8 more)

### Community 11 - "chair.ts"
Cohesion: 0.09
Nodes (29): assignableSeats(), ChairOptions, enabledSeats(), CheckRequest, ChairCall, acceptance, Checked, checkFill() (+21 more)

### Community 12 - "detect.ts"
Cohesion: 0.11
Nodes (23): CheckDef, CHECKS, COMMAND_FIXES, detectAgy(), detectAll(), detectClaude(), detectCodex(), detectGh() (+15 more)

### Community 13 - "RunError"
Cohesion: 0.12
Nodes (5): settle(), checkStart(), RunError, CheckHooks, LimitGate

### Community 14 - "compilerOptions"
Cohesion: 0.07
Nodes (26): compilerOptions, noEmit, outDir, rootDir, sourceMap, exclude, extends, include (+18 more)

### Community 15 - "prototype/src/components/Dialogs.tsx"
Cohesion: 0.36
Nodes (9): HelpDialog(), NewTaskDialog(), reset(), submit(), Row(), SettingsDialog(), seg(), Dialog() (+1 more)

### Community 16 - "which.ts"
Cohesion: 0.15
Nodes (22): CommandResult, installIfNeeded(), MAX_CHECK_OUTPUT, runShell(), tailOf(), realGh(), systemProbe(), buildCmdLine() (+14 more)

### Community 17 - "TaskInfo"
Cohesion: 0.14
Nodes (14): runsApi(), CheckLoop, say(), stopped(), say(), say(), say(), conflictFeedback() (+6 more)

### Community 19 - "check.test.ts"
Cohesion: 0.09
Nodes (19): app, bus, checks, ciRuns, dataDir, db, fakeGh(), fixtures (+11 more)

### Community 20 - "db/runs.ts"
Cohesion: 0.11
Nodes (27): id, MAX_NOTE, noteBody, notesApi(), addNote(), addRunError(), asSeat(), AUTOMATIC_SEATS_SQL (+19 more)

### Community 21 - "web/src/components/flow/buildFlow.ts"
Cohesion: 0.13
Nodes (18): STATE_LABELS, buildTaskFlow(), add(), handlePositions(), labelBgStyle, labelStyle, place(), StepData (+10 more)

### Community 22 - "getTable"
Cohesion: 0.12
Nodes (20): acceptance, createBody, dependsOn, details, firstIssue(), HEARTBEAT_MS, id, NO_RUNS (+12 more)

### Community 23 - "server/index.ts"
Cohesion: 0.06
Nodes (48): createRun(), endRun(), setRunSession(), createTable(), findByPath(), claudeLimits(), DEMO_PARTS, DEMO_PORT (+40 more)

### Community 24 - "prototype/src/components/Middle.tsx"
Cohesion: 0.18
Nodes (24): App(), MobileTab, Shell(), ChatBar(), Toasts(), DrawerTab, kindColor, LiveLog() (+16 more)

### Community 25 - "ref_react"
Cohesion: 0.14
Nodes (19): buildPlanFlow(), buildTaskFlow(), add(), handlePositions(), place(), stateWord(), StepData, StepFields (+11 more)

### Community 26 - "ref_node_path"
Cohesion: 0.09
Nodes (24): better-sqlite3, vitest, app, db, fakeCheck, headers, root, token (+16 more)

### Community 27 - "useStore"
Cohesion: 0.32
Nodes (19): ActionCard(), ApprovalCard(), DoneCard(), FailedCard(), HandoffCard(), HandsOnCard(), LimitCard(), ReviewCard() (+11 more)

### Community 28 - "prototype/src/components/ui.tsx"
Cohesion: 0.15
Nodes (16): mentions, subline(), TaskCard(), TaskList(), GithubMark(), Meter(), Size, Variant (+8 more)

### Community 29 - "plans.ts"
Cohesion: 0.13
Nodes (18): zod, approveBody, chatBody, fillBody, firstIssue(), id, latestMessages(), MessageRow (+10 more)

### Community 30 - "chair.test.ts"
Cohesion: 0.09
Nodes (18): app, askGoal(), bus, chair, dataDir, db, dispatcher, fixtures (+10 more)

### Community 31 - "RunManager"
Cohesion: 0.13
Nodes (8): addRunEvent(), moveTaskIf(), runBaseSha(), setRunChanges(), fallbackNote(), RunManager, ChangedFile, StartableSeat

### Community 32 - "usage/limits.ts"
Cohesion: 0.16
Nodes (18): activeAlerts(), addAlert(), AlertRow, cleanLevels(), DEFAULT_ALERT_LEVELS, DEFAULT_STOP_AT, dismissAlert(), ensureRow() (+10 more)

### Community 33 - "manager.test.ts"
Cohesion: 0.09
Nodes (20): logText(), listRunEvents(), limitEvidence(), agyFixture, bus, codexFixture, dataDir, db (+12 more)

### Community 34 - "web/src/components/Middle.tsx"
Cohesion: 0.20
Nodes (19): CheckingNote(), seg(), buildPlanFlow(), depthOf(), StepFlow(), LiveLog(), Middle(), Overview() (+11 more)

### Community 35 - "devDependencies"
Cohesion: 0.10
Nodes (20): devDependencies, eslint@^10.16.0, tailwindcss@^4.3.5, tsx@^4.23.15, @types/better-sqlite3@^9.6.0, @types/node@^26.6.11, @types/react@^19.3.3, @types/react-dom@^19.3.0 (+12 more)

### Community 36 - "app.ts"
Cohesion: 0.07
Nodes (35): children, env, root, token, issuesApi(), app, bus, db (+27 more)

### Community 37 - "compilerOptions"
Cohesion: 0.12
Nodes (16): compilerOptions, isolatedModules, jsx, lib, module, moduleResolution, noEmit, noFallthroughCasesInSwitch (+8 more)

### Community 38 - "RunEventData"
Cohesion: 0.25
Nodes (8): AgyStreamParser, isObj(), num(), parseAll(), clip(), CodexStreamParser, isObj(), RunEventData

### Community 39 - "web/src/components/RightPanel.tsx"
Cohesion: 0.25
Nodes (13): agentsText(), Alerts(), LimitRow(), Notes(), RETURN_TIMES, RightPanel(), SeatCard(), Seats() (+5 more)

### Community 40 - "getTask"
Cohesion: 0.25
Nodes (6): dismissOutAlerts(), getTask(), server, LimitService, whenText(), SeatOut

### Community 41 - "web/src/components/ActionCard.tsx"
Cohesion: 0.12
Nodes (44): @tanstack/react-query, Checker, PLAN_MODELS, api, ActionCard(), ApprovalCard(), Card(), DoneCard() (+36 more)

### Community 42 - "compilerOptions"
Cohesion: 0.12
Nodes (16): compilerOptions, allowImportingTsExtensions, isolatedModules, jsx, lib, module, moduleResolution, noEmit (+8 more)

### Community 43 - "dependencies"
Cohesion: 0.11
Nodes (19): dependencies, better-sqlite3@^13.2.0, @fontsource-variable/inter@^5.3.1, @fontsource-variable/jetbrains-mono@^5.3.1, hono@^5.0.0, @hono/node-server@^2.1.11, lucide-react@^1.90.0, react@^19.3.1 (+11 more)

### Community 44 - "db/tables.ts"
Cohesion: 0.13
Nodes (18): cloneBody, connectBody, folderPath, updateBody, asLimitRule(), isChair(), SeatRow, seatsFor() (+10 more)

### Community 45 - "notes.test.ts"
Cohesion: 0.16
Nodes (13): app, bus, db, fakeCheck, folder, headers, root, token (+5 more)

### Community 46 - "manager.ts"
Cohesion: 0.10
Nodes (32): Active, AfterRun, Interruption, LimitHook, RecoveredRun, Resumer, StartOptions, FIXED_PROMPT (+24 more)

### Community 47 - "SeatId"
Cohesion: 0.25
Nodes (9): ChatParse, parseChat(), quickDraft(), SEAT_ALIASES, TITLE_WORDS, titleFrom(), SeatId, submit() (+1 more)

### Community 48 - "code-map.yml"
Cohesion: 0.08
Nodes (23): concurrency, cancel-in-progress, group, jobs, rebuild, name, on, push (+15 more)

### Community 49 - "Welcome.tsx"
Cohesion: 0.14
Nodes (16): ChairSeat, ConnectResponse, ApiError, request(), ChairStep(), ConnectedTable(), ConnectStep(), handle() (+8 more)

### Community 50 - "package.json"
Cohesion: 0.14
Nodes (13): bugs, url, description, @tailwindcss/vite@^4.3.5, engines, node, homepage, @tailwindcss/vite (+5 more)

### Community 51 - "keep-awake.ts"
Cohesion: 0.14
Nodes (13): hono, body, powerApi(), encodeCommand(), getKeepAwake(), HelperCommand, helperCommand(), KeepAwake (+5 more)

### Community 52 - "claude-stream.ts"
Cohesion: 0.11
Nodes (16): SeatParser, Json, shortPath(), ClaudeResult, extractForTheTeam(), Json, MAX_RESULT_CHARS, num() (+8 more)

### Community 53 - "components/Workflow.tsx"
Cohesion: 0.09
Nodes (23): Props, seatOptionText(), TaskDraft, TaskForm(), AnyNode, FitOnCountChange(), nodeTypes, PreviewNode (+15 more)

### Community 54 - "limit-rules.ts"
Cohesion: 0.18
Nodes (12): SavedOut, DueAlert, dueAlerts(), isLimitText(), limitResetFromText(), pickMoveSeat(), none, NOW (+4 more)

### Community 55 - "worktrees.ts"
Cohesion: 0.14
Nodes (30): mergeBaseIntoBranch(), cloneRepo(), git(), gitBinary(), GitError, githubRepoFromRemote(), initRepo(), inspectFolder() (+22 more)

### Community 56 - "prompts.ts"
Cohesion: 0.25
Nodes (16): ChairContext, checkPrompt(), fillPrompt(), finish(), HOW_TO_PLAN, notesSection(), planPrompt(), projectSection() (+8 more)

### Community 57 - "qr.ts"
Cohesion: 0.12
Nodes (22): addEccAndInterleave(), alignmentPositions(), applyMask(), BLOCKS_M, dataCodewords(), drawCodewords(), drawFinder(), drawFormatBits() (+14 more)

### Community 58 - "Checklist.tsx"
Cohesion: 0.23
Nodes (10): CHECK_IDS, CheckId, CheckStatus, Checklist(), CheckRow(), ChecksState, CopyButton(), SkeletonRow() (+2 more)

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
Cohesion: 0.27
Nodes (9): resumeStreak(), INTERRUPTED_TEXT, MAX_RESUMES, ResumeDecision, resumeDecision(), ResumeInput, ResumeReason, base (+1 more)

### Community 66 - "CLAUDE.md"
Cohesion: 0.33
Nodes (5): Code map (read this first), Commands (once Step 1 exists), How we work, Rules, What this is

### Community 67 - "db/tasks.ts"
Cohesion: 0.14
Nodes (18): updateTable(), asSeat(), asState(), createTask(), depsOf(), listTasks(), NewTask, parseList() (+10 more)

### Community 68 - "Chair"
Cohesion: 0.21
Nodes (9): chatApi(), Chair, ChairError, addMessage(), createPlan(), getPlan(), movePlan(), ChatMessage (+1 more)

### Community 70 - "EventBus"
Cohesion: 0.15
Nodes (6): Dispatcher, readyToStart(), listTables(), EventBus, LimitWait, ServerEvent

### Community 71 - "allowScripts"
Cohesion: 0.67
Nodes (3): allowScripts, better-sqlite3, esbuild@0.28.2

### Community 72 - "repository"
Cohesion: 0.67
Nodes (3): repository, type, url

### Community 73 - "notifier.ts"
Cohesion: 0.10
Nodes (26): body, notifyApi(), cleanServer(), DEFAULT_NTFY_SERVER, defaults(), getNotifySettings(), newTopic(), NotifyPatch (+18 more)

### Community 74 - "api/usage.ts"
Cohesion: 0.10
Nodes (20): firstIssue(), id, levels, limitBody, moveBody, seat, settingsBody, usageApi() (+12 more)

### Community 75 - "context.test.ts"
Cohesion: 0.19
Nodes (16): latestNotes(), setRunWorktree(), setTaskWorktree(), taskWorktree(), branchStart(), buildContext(), busyTasks(), fileOwners() (+8 more)

### Community 77 - "Part B: Step-by-step build guide"
Cohesion: 0.11
Nodes (18): How to work through this (and save usage), Part B: Step-by-step build guide, Step 0. Your computer (once, about 15 minutes), Step 10. Usage meters, alerts, limit fallback ✅ done, Step 11. Phone notifications ✅ done, Step 12. GitHub Issues sync ✅ done, Step 13. Sleep, wake, and restarts ✅ done, Step 14. Polish and first impression ✅ done (+10 more)

### Community 78 - "redactSecrets"
Cohesion: 0.35
Nodes (5): ClaudeStreamParser, isObj(), resultText(), parseAll(), redactSecrets()

### Community 79 - "Roundtable"
Cohesion: 0.22
Nodes (9): Demo mode, FAQ, For developers, Install (about 5 minutes, Windows), Roundtable, Safety, Settings worth knowing, The seats (+1 more)

### Community 80 - "tasks.test.ts"
Cohesion: 0.18
Nodes (8): app, bus, db, fakeCheck, headers, token, CheckItem, TasksResponse

### Community 82 - "TableInfo"
Cohesion: 0.12
Nodes (20): id, deleteTask(), GhRunner, issueBody(), IssueSync, IssueSyncOptions, Json, LABEL_COLORS (+12 more)

### Community 83 - ".runSeat"
Cohesion: 0.25
Nodes (3): setRunPid(), SeatDriver, LineSplitter

### Community 84 - "api/usage.test.ts"
Cohesion: 0.17
Nodes (9): app, bridge, bus, db, dir, headers, limits, token (+1 more)

### Community 85 - "service.ts"
Cohesion: 0.11
Nodes (28): codexSessionsDir(), findCodexRollout(), readCodexTokenLines(), subdirs(), seatOut(), agyUsage(), fullest(), Bucket (+20 more)

### Community 86 - "tablesApi"
Cohesion: 0.38
Nodes (4): ApiDeps, connect(), firstIssue(), tablesApi()

### Community 87 - "runner.ts"
Cohesion: 0.27
Nodes (8): ChairAnswer, ChairCallInput, claudeChairCall(), isObj(), Json, readClaudeJson(), chairArgs(), findClaude()

### Community 88 - "Roundtable: the plan"
Cohesion: 0.33
Nodes (3): Part C: Later, Part D: Open questions (fill in during the build), Roundtable: the plan

## Knowledge Gaps
- **11 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `TaskInfo` connect `TaskInfo` to `shared/types.ts`, `check.ts`, `TablePage.tsx`, `web/src/components/ChatBar.tsx`, `web/src/components/ui.tsx`, `web/src/components/TaskDrawer.tsx`, `chair.ts`, `check.test.ts`, `web/src/components/flow/buildFlow.ts`, `getTable`, `chair.test.ts`, `RunManager`, `manager.test.ts`, `web/src/components/Middle.tsx`, `web/src/components/RightPanel.tsx`, `web/src/components/ActionCard.tsx`, `manager.ts`, `components/Workflow.tsx`, `prompts.ts`, `db/tasks.ts`, `Chair`, `EventBus`, `notifier.ts`, `api/usage.ts`, `tasks.test.ts`, `TableInfo`, `api/usage.test.ts`?**
  _High betweenness centrality (0.051) - this node is a cross-community bridge._
- **Should `shared/types.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.07505285412262157 - nodes in this community are weakly interconnected._
- **Why does `LimitService` connect `getTask` to `usage/limits.ts`, `db/tasks.ts`, `app.ts`, `EventBus`, `Part A: What we are building`, `api/usage.ts`, `Part B: Step-by-step build guide`, `RunError`, `api/usage.test.ts`, `server/index.ts`, `shutdown`?**
  _High betweenness centrality (0.038) - this node is a cross-community bridge._
- **Should `check.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.0990990990990991 - nodes in this community are weakly interconnected._
- **Why does `vitest` connect `ref_node_path` to `check.ts`, `chair.ts`, `detect.ts`, `which.ts`, `check.test.ts`, `server/index.ts`, `chair.test.ts`, `manager.test.ts`, `devDependencies`, `app.ts`, `web/src/components/ActionCard.tsx`, `notes.test.ts`, `manager.ts`, `SeatId`, `package.json`, `keep-awake.ts`, `claude-stream.ts`, `components/Workflow.tsx`, `limit-rules.ts`, `qr.ts`, `resume.ts`, `db/tasks.ts`, `notifier.ts`, `context.test.ts`, `tasks.test.ts`, `WakeDetector`, `TableInfo`, `api/usage.test.ts`, `service.ts`?**
  _High betweenness centrality (0.034) - this node is a cross-community bridge._
- **Should `TablePage.tsx` be split into smaller, more focused modules?**
  _Cohesion score 0.08865248226950355 - nodes in this community are weakly interconnected._
- **Should `web/src/components/ChatBar.tsx` be split into smaller, more focused modules?**
  _Cohesion score 0.09747899159663866 - nodes in this community are weakly interconnected._