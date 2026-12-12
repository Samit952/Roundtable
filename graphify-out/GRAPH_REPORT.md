# Graph Report - Roundtable  (2026-12-12)

## Corpus Check
- 198 files · ~151,919 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 7 file(s) not represented in the graph (top: (none) 3, .jsonl 3, .zip 1)

## Summary
- 1972 nodes · 5905 edges · 90 communities (83 shown, 7 thin omitted)
- Extraction: 98% EXTRACTED · 2% INFERRED · 0% AMBIGUOUS · INFERRED: 147 edges (avg confidence: 0.85)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `13784365`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- claude-stream.ts
- shared/types.ts
- check.ts
- TablePage.tsx
- web/src/components/Middle.tsx
- cx
- web/src/components/ActionCard.tsx
- prototype/package.json
- store.tsx
- Part A: What we are building
- SeatId
- chair.ts
- detect.ts
- .start
- compilerOptions
- prototype/src/components/Dialogs.tsx
- which.ts
- TaskInfo
- ref_node_fs
- check.test.ts
- db/runs.ts
- web/src/components/flow/buildFlow.ts
- db/tasks.ts
- server/index.ts
- prototype/src/components/Middle.tsx
- prototype/src/components/flow/buildFlow.ts
- ref_node_path
- useStore
- prototype/src/components/ui.tsx
- getTable
- chair.test.ts
- RunManager
- prompts.ts
- manager.test.ts
- web/src/components/TaskDrawer.tsx
- devDependencies
- app.ts
- compilerOptions
- readings.ts
- web/src/components/RightPanel.tsx
- usage/limits.ts
- web/src/components/Dialogs.tsx
- compilerOptions
- dependencies
- git/issues.ts
- notes.test.ts
- claude.ts
- TaskForm.tsx
- code-map.yml
- Welcome.tsx
- package.json
- EventBus
- redactSecrets
- components/Workflow.tsx
- context.test.ts
- worktrees.ts
- ref_node_child_process
- qr.ts
- UsageService
- Code map (Graphify)
- scripts
- eslint.config.js
- AGENTS.md
- Roundtable prototype
- manager.ts
- graphify-setup.sh
- CLAUDE.md
- @vitejs/plugin-react@^6.3.1
- Chair
- Props
- Props
- allowScripts
- repository
- notifier.ts
- claude-bridge.ts
- api/tables.ts
- db/notify.ts
- Part B: Step-by-step build guide
- api/usage.ts
- Roundtable
- agy-stream.test.ts
- WakeDetector
- TableInfo
- SEAT_INFO
- api/usage.test.ts
- limits.test.ts
- Checklist.tsx
- runner.ts
- Roundtable: the plan
- fakeProbe

## God Nodes (most connected - your core abstractions)
1. `TaskInfo` - 50 edges
2. `redactSecrets()` - 49 edges
3. `cx()` - 49 edges
4. `SeatId` - 48 edges
5. `TableInfo` - 45 edges
6. `RunManager` - 43 edges
7. `getTask()` - 42 edges
8. `EventBus` - 42 edges
9. `vitest` - 41 edges
10. `getTable()` - 39 edges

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

## Communities (90 total, 7 thin omitted)

### Community 0 - "claude-stream.ts"
Cohesion: 0.15
Nodes (12): ClaudeResult, ClaudeStreamParser, isObj(), Json, LineSplitter, MAX_RESULT_CHARS, num(), resultText() (+4 more)

### Community 1 - "shared/types.ts"
Cohesion: 0.08
Nodes (35): after, feedbackBody, id, startBody, ApiError, ApprovePlanRequest, ChatRequest, CloneRequest (+27 more)

### Community 2 - "check.ts"
Cohesion: 0.10
Nodes (34): say(), CheckLoopOptions, CommandResult, installIfNeeded(), MAX_CHECK_OUTPUT, runShell(), tailOf(), POLL_MS (+26 more)

### Community 3 - "TablePage.tsx"
Cohesion: 0.10
Nodes (38): App(), Session, Message(), Mark(), readTheme(), Shell(), Theme, ThemeButton() (+30 more)

### Community 4 - "web/src/components/Middle.tsx"
Cohesion: 0.13
Nodes (28): parseChat(), PLAN_MODELS, PlanModel, refresh(), useApprovePlan(), useCancelPlan(), useChat(), useFill() (+20 more)

### Community 5 - "cx"
Cohesion: 0.10
Nodes (34): RunEvent, roundText(), seg(), LiveLog(), countLines(), Line(), Row(), RunLog() (+26 more)

### Community 6 - "web/src/components/ActionCard.tsx"
Cohesion: 0.24
Nodes (18): ActionCard(), ApprovalCard(), Card(), DoneCard(), FailedCard(), highestUse(), LimitCard(), ReviewCard() (+10 more)

### Community 7 - "prototype/package.json"
Cohesion: 0.07
Nodes (38): dependencies, @fontsource-variable/inter@^5.3.1, @fontsource-variable/jetbrains-mono@^5.3.1, lucide-react@^1.90.0, react@^19.3.1, react-dom@^19.3.1, @xyflow/react@^13.1.0, description (+30 more)

### Community 8 - "store.tsx"
Cohesion: 0.08
Nodes (36): alerts, chat, fakePlanFor(), liveLogScript, notes, otherTables, seats, table (+28 more)

### Community 9 - "Part A: What we are building"
Cohesion: 0.12
Nodes (16): A10. Usage meters and alerts, A11. Notifications, A12. Git and GitHub, A13. Sleep, lid closed, restarts, A14. Safety rules (non-negotiable), A15. How it's built, A1. The idea in one paragraph, A2. Goals for v1 (+8 more)

### Community 10 - "SeatId"
Cohesion: 0.27
Nodes (5): getTask(), server, LimitService, whenText(), SeatId

### Community 11 - "chair.ts"
Cohesion: 0.09
Nodes (30): assignableSeats(), ChairOptions, enabledSeats(), ChairContext, Retry, ChairCall, acceptance, Checked (+22 more)

### Community 12 - "detect.ts"
Cohesion: 0.14
Nodes (22): CheckDef, CHECKS, COMMAND_FIXES, detectAgy(), detectAll(), detectClaude(), detectCodex(), detectGh() (+14 more)

### Community 14 - "compilerOptions"
Cohesion: 0.07
Nodes (26): compilerOptions, noEmit, outDir, rootDir, sourceMap, exclude, extends, include (+18 more)

### Community 15 - "prototype/src/components/Dialogs.tsx"
Cohesion: 0.19
Nodes (9): HelpDialog(), NewTaskDialog(), reset(), submit(), Row(), SettingsDialog(), seg(), Dialog() (+1 more)

### Community 16 - "which.ts"
Cohesion: 0.24
Nodes (11): systemProbe(), buildCmdLine(), expandWinVars(), EXT_RANK, firstExisting(), freshPath(), mergePathLists(), parseRegQuery() (+3 more)

### Community 17 - "TaskInfo"
Cohesion: 0.10
Nodes (21): runsApi(), CheckLoop, say(), stopped(), say(), prBody(), settle(), CheckRow (+13 more)

### Community 18 - "ref_node_fs"
Cohesion: 0.09
Nodes (17): app, db, fakeCheck, headers, root, token, devTokenFile(), loadDevToken() (+9 more)

### Community 19 - "check.test.ts"
Cohesion: 0.09
Nodes (18): app, bus, checks, ciRuns, dataDir, db, fakeGh(), fixtures (+10 more)

### Community 20 - "db/runs.ts"
Cohesion: 0.13
Nodes (22): notesApi(), addNote(), addRunError(), asSeat(), deleteNote(), listNotes(), listRuns(), NoteRow (+14 more)

### Community 21 - "web/src/components/flow/buildFlow.ts"
Cohesion: 0.13
Nodes (18): STATE_LABELS, buildTaskFlow(), add(), handlePositions(), labelBgStyle, labelStyle, place(), StepData (+10 more)

### Community 22 - "db/tasks.ts"
Cohesion: 0.07
Nodes (34): acceptance, createBody, dependsOn, details, firstIssue(), HEARTBEAT_MS, id, NO_RUNS (+26 more)

### Community 23 - "server/index.ts"
Cohesion: 0.06
Nodes (50): createRun(), setRunSession(), asLimitRule(), createTable(), findByPath(), isChair(), SeatRow, seatsFor() (+42 more)

### Community 24 - "prototype/src/components/Middle.tsx"
Cohesion: 0.18
Nodes (24): App(), MobileTab, Shell(), ChatBar(), Toasts(), DrawerTab, kindColor, LiveLog() (+16 more)

### Community 25 - "prototype/src/components/flow/buildFlow.ts"
Cohesion: 0.15
Nodes (18): buildPlanFlow(), buildTaskFlow(), add(), handlePositions(), place(), stateWord(), StepData, StepFields (+10 more)

### Community 26 - "ref_node_path"
Cohesion: 0.18
Nodes (12): better-sqlite3, vitest, openDb(), loadMigrations(), migrate(), Migration, A15_TABLES, runsToday() (+4 more)

### Community 27 - "useStore"
Cohesion: 0.32
Nodes (19): ActionCard(), ApprovalCard(), DoneCard(), FailedCard(), HandoffCard(), HandsOnCard(), LimitCard(), ReviewCard() (+11 more)

### Community 28 - "prototype/src/components/ui.tsx"
Cohesion: 0.16
Nodes (15): mentions, subline(), TaskCard(), TaskList(), GithubMark(), Meter(), Size, Variant (+7 more)

### Community 29 - "getTable"
Cohesion: 0.13
Nodes (23): approveBody, chatApi(), chatBody, fillBody, firstIssue(), id, askGoal(), createPlan() (+15 more)

### Community 30 - "chair.test.ts"
Cohesion: 0.10
Nodes (16): app, bus, chair, dataDir, db, dispatcher, fixtures, footerPlan (+8 more)

### Community 31 - "RunManager"
Cohesion: 0.11
Nodes (6): addRunEvent(), endRun(), setRunPid(), RunManager, SeatDriver, StartableSeat

### Community 32 - "prompts.ts"
Cohesion: 0.24
Nodes (15): checkPrompt(), CheckRequest, fillPrompt(), finish(), HOW_TO_PLAN, notesSection(), planPrompt(), projectSection() (+7 more)

### Community 33 - "manager.test.ts"
Cohesion: 0.11
Nodes (18): logText(), listRunEvents(), taskWorktree(), agyFixture, bus, codexFixture, dataDir, db (+10 more)

### Community 34 - "web/src/components/TaskDrawer.tsx"
Cohesion: 0.12
Nodes (28): Checker, RunInfo, formatTime(), queuedText(), StateChip(), CHECKER_NAMES, CheckHistory(), message() (+20 more)

### Community 35 - "devDependencies"
Cohesion: 0.10
Nodes (20): devDependencies, eslint@^10.16.0, tailwindcss@^4.3.5, @tailwindcss/vite@^4.3.5, tsx@^4.23.15, @types/better-sqlite3@^9.6.0, @types/node@^26.6.11, @types/react-dom@^19.3.0 (+12 more)

### Community 36 - "app.ts"
Cohesion: 0.07
Nodes (39): hono, id, issuesApi(), app, bus, db, headers, notifier (+31 more)

### Community 37 - "compilerOptions"
Cohesion: 0.12
Nodes (16): compilerOptions, isolatedModules, jsx, lib, module, moduleResolution, noEmit, noFallthroughCasesInSwitch (+8 more)

### Community 38 - "readings.ts"
Cohesion: 0.22
Nodes (18): agyUsage(), fullest(), Bucket, clampPct(), claudeStatusUsage(), one(), claudeUsage(), one() (+10 more)

### Community 39 - "web/src/components/RightPanel.tsx"
Cohesion: 0.25
Nodes (13): agentsText(), Alerts(), LimitRow(), Notes(), RETURN_TIMES, RightPanel(), SeatCard(), Seats() (+5 more)

### Community 40 - "usage/limits.ts"
Cohesion: 0.09
Nodes (35): activeAlerts(), addAlert(), AlertRow, cleanLevels(), DEFAULT_ALERT_LEVELS, DEFAULT_STOP_AT, dismissAlert(), dismissOutAlerts() (+27 more)

### Community 41 - "web/src/components/Dialogs.tsx"
Cohesion: 0.19
Nodes (27): @tanstack/react-query, api, HelpDialog(), IssuesSyncRow(), LIMIT_HINTS, MODEL_NAMES, NewTaskBody(), NewTaskDialog() (+19 more)

### Community 42 - "compilerOptions"
Cohesion: 0.12
Nodes (16): compilerOptions, allowImportingTsExtensions, isolatedModules, jsx, lib, module, moduleResolution, noEmit (+8 more)

### Community 43 - "dependencies"
Cohesion: 0.11
Nodes (18): dependencies, better-sqlite3@^13.2.0, @fontsource-variable/inter@^5.3.1, @fontsource-variable/jetbrains-mono@^5.3.1, hono@^5.0.0, @hono/node-server@^2.1.11, lucide-react@^1.90.0, react@^19.3.1 (+10 more)

### Community 44 - "git/issues.ts"
Cohesion: 0.09
Nodes (20): Dispatcher, readyToStart(), listTables(), listTasks(), GhRunner, issueBody(), IssueSyncOptions, Json (+12 more)

### Community 45 - "notes.test.ts"
Cohesion: 0.12
Nodes (19): id, MAX_NOTE, noteBody, app, bus, db, fakeCheck, folder (+11 more)

### Community 46 - "claude.ts"
Cohesion: 0.21
Nodes (14): FIXED_PROMPT, spawnAgy(), CLAUDE_ALLOWED_TOOLS, PARENT_SESSION_VARS, SeatCommand, spawnClaude(), codexArgs(), findCodex() (+6 more)

### Community 47 - "TaskForm.tsx"
Cohesion: 0.17
Nodes (10): ChatParse, quickDraft(), SEAT_ALIASES, TITLE_WORDS, titleFrom(), SeatConfig, Props, TaskDraft (+2 more)

### Community 48 - "code-map.yml"
Cohesion: 0.08
Nodes (23): concurrency, cancel-in-progress, group, jobs, rebuild, name, on, push (+15 more)

### Community 49 - "Welcome.tsx"
Cohesion: 0.18
Nodes (13): ChairSeat, ChairStep(), ConnectedTable(), ConnectStep(), handle(), submit(), FolderField(), message() (+5 more)

### Community 50 - "package.json"
Cohesion: 0.14
Nodes (13): bugs, url, description, @types/react@^19.3.3, engines, node, homepage, @types/react (+5 more)

### Community 51 - "EventBus"
Cohesion: 0.12
Nodes (13): body, powerApi(), EventBus, encodeCommand(), getKeepAwake(), HelperCommand, helperCommand(), KeepAwake (+5 more)

### Community 52 - "redactSecrets"
Cohesion: 0.14
Nodes (18): SeatParser, AgyStreamParser, isObj(), Json, num(), shortPath(), parseAll(), clip() (+10 more)

### Community 53 - "components/Workflow.tsx"
Cohesion: 0.13
Nodes (18): AnyNode, FitOnCountChange(), nodeTypes, PreviewNode, PreviewNodeData, Props, TaskNode, TaskNodeData (+10 more)

### Community 54 - "context.test.ts"
Cohesion: 0.17
Nodes (16): latestNotes(), RT_DIR, branchStart(), buildContext(), busyTasks(), parsePorcelainZ(), db, repo (+8 more)

### Community 55 - "worktrees.ts"
Cohesion: 0.15
Nodes (28): cloneRepo(), git(), gitBinary(), GitError, githubRepoFromRemote(), initRepo(), inspectFolder(), lastLines() (+20 more)

### Community 56 - "ref_node_child_process"
Cohesion: 0.15
Nodes (6): children, env, root, token, openBrowser(), webPort

### Community 57 - "qr.ts"
Cohesion: 0.12
Nodes (22): addEccAndInterleave(), alignmentPositions(), applyMask(), BLOCKS_M, dataCodewords(), drawCodewords(), drawFinder(), drawFormatBits() (+14 more)

### Community 58 - "UsageService"
Cohesion: 0.33
Nodes (3): rereset(), UsageService, SeatUsage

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

### Community 64 - "manager.ts"
Cohesion: 0.11
Nodes (19): resumeStreak(), Active, AfterRun, fallbackNote(), Interruption, LimitHook, RecoveredRun, Resumer (+11 more)

### Community 66 - "CLAUDE.md"
Cohesion: 0.33
Nodes (5): Code map (read this first), Commands (once Step 1 exists), How we work, Rules, What this is

### Community 68 - "Chair"
Cohesion: 0.21
Nodes (6): Chair, ChairError, addMessage(), movePlan(), ChatMessage, PlanInfo

### Community 71 - "allowScripts"
Cohesion: 0.67
Nodes (3): allowScripts, better-sqlite3, esbuild@0.28.2

### Community 72 - "repository"
Cohesion: 0.67
Nodes (3): repository, type, url

### Community 73 - "notifier.ts"
Cohesion: 0.14
Nodes (11): alertPush(), clip(), Notifier, NotifierOptions, taskPush(), Sent, FetchFn, Push (+3 more)

### Community 74 - "claude-bridge.ts"
Cohesion: 0.16
Nodes (10): BRIDGE_SCRIPT, BridgeError, BridgeOptions, ClaudeBridge, claudeSettingsPath(), q(), State, StatusLine (+2 more)

### Community 75 - "api/tables.ts"
Cohesion: 0.13
Nodes (16): zod@^4.6.7, zod, ApiDeps, cloneBody, connect(), connectBody, firstIssue(), folderPath (+8 more)

### Community 76 - "db/notify.ts"
Cohesion: 0.22
Nodes (15): body, notifyApi(), cleanServer(), DEFAULT_NTFY_SERVER, defaults(), getNotifySettings(), newTopic(), NotifyPatch (+7 more)

### Community 77 - "Part B: Step-by-step build guide"
Cohesion: 0.11
Nodes (18): How to work through this (and save usage), Part B: Step-by-step build guide, Step 0. Your computer (once, about 15 minutes), Step 10. Usage meters, alerts, limit fallback ✅ done, Step 11. Phone notifications ✅ done, Step 12. GitHub Issues sync ✅ done, Step 13. Sleep, wake, and restarts ✅ done, Step 14. Polish and first impression ✅ done (+10 more)

### Community 78 - "api/usage.ts"
Cohesion: 0.15
Nodes (13): firstIssue(), id, levels, limitBody, moveBody, seat, settingsBody, usageApi() (+5 more)

### Community 79 - "Roundtable"
Cohesion: 0.22
Nodes (9): Demo mode, FAQ, For developers, Install (about 5 minutes, Windows), Roundtable, Safety, Settings worth knowing, The seats (+1 more)

### Community 80 - "agy-stream.test.ts"
Cohesion: 0.19
Nodes (11): AGY_SETTINGS_FILE, agyArgs(), agyPermissions(), agySettings(), escapeRegex(), findAgy(), PLAIN_TAIL, here (+3 more)

### Community 81 - "WakeDetector"
Cohesion: 0.16
Nodes (3): shutdown(), WakeDetector, WakeDetectorOptions

### Community 82 - "TableInfo"
Cohesion: 0.36
Nodes (3): IssueSync, parse(), TableInfo

### Community 83 - "SEAT_INFO"
Cohesion: 0.19
Nodes (10): FillTask, PlanTask, SEAT_INFO, EditTask, fromEdit(), lines(), message(), PlanEditor() (+2 more)

### Community 84 - "api/usage.test.ts"
Cohesion: 0.15
Nodes (10): app, bridge, bus, db, dir, headers, limits, token (+2 more)

### Community 85 - "limits.test.ts"
Cohesion: 0.18
Nodes (10): newTask(), createTask(), task(), task(), newTask(), usage(), LimitWait, claudeReports() (+2 more)

### Community 86 - "Checklist.tsx"
Cohesion: 0.21
Nodes (11): CHECK_IDS, CheckId, CheckItem, CheckStatus, Checklist(), CheckRow(), ChecksState, CopyButton() (+3 more)

### Community 87 - "runner.ts"
Cohesion: 0.24
Nodes (9): CHAIR_PROMPT, ChairAnswer, ChairCallInput, claudeChairCall(), isObj(), Json, readClaudeJson(), chairArgs() (+1 more)

### Community 88 - "Roundtable: the plan"
Cohesion: 0.33
Nodes (3): Part C: Later, Part D: Open questions (fill in during the build), Roundtable: the plan

## Knowledge Gaps
- **7 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `TaskInfo` connect `TaskInfo` to `shared/types.ts`, `check.ts`, `TablePage.tsx`, `web/src/components/Middle.tsx`, `cx`, `web/src/components/ActionCard.tsx`, `chair.ts`, `check.test.ts`, `web/src/components/flow/buildFlow.ts`, `db/tasks.ts`, `chair.test.ts`, `RunManager`, `prompts.ts`, `manager.test.ts`, `web/src/components/TaskDrawer.tsx`, `app.ts`, `web/src/components/RightPanel.tsx`, `web/src/components/Dialogs.tsx`, `git/issues.ts`, `TaskForm.tsx`, `components/Workflow.tsx`, `context.test.ts`, `worktrees.ts`, `manager.ts`, `Chair`, `notifier.ts`, `api/usage.ts`, `SEAT_INFO`, `api/usage.test.ts`?**
  _High betweenness centrality (0.053) - this node is a cross-community bridge._
- **Should `shared/types.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.07692307692307693 - nodes in this community are weakly interconnected._
- **Why does `TableInfo` connect `TableInfo` to `shared/types.ts`, `check.ts`, `TablePage.tsx`, `web/src/components/Middle.tsx`, `cx`, `web/src/components/ActionCard.tsx`, `chair.ts`, `TaskInfo`, `ref_node_fs`, `server/index.ts`, `prompts.ts`, `web/src/components/TaskDrawer.tsx`, `app.ts`, `web/src/components/RightPanel.tsx`, `web/src/components/Dialogs.tsx`, `git/issues.ts`, `notes.test.ts`, `TaskForm.tsx`, `Welcome.tsx`, `context.test.ts`, `worktrees.ts`, `Chair`, `SEAT_INFO`, `api/usage.test.ts`?**
  _High betweenness centrality (0.041) - this node is a cross-community bridge._
- **Should `check.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.10128205128205128 - nodes in this community are weakly interconnected._
- **Why does `LimitService` connect `SeatId` to `app.ts`, `usage/limits.ts`, `Part A: What we are building`, `Part B: Step-by-step build guide`, `api/usage.ts`, `WakeDetector`, `api/usage.test.ts`, `limits.test.ts`, `server/index.ts`, `UsageService`?**
  _High betweenness centrality (0.036) - this node is a cross-community bridge._
- **Should `TablePage.tsx` be split into smaller, more focused modules?**
  _Cohesion score 0.09551020408163265 - nodes in this community are weakly interconnected._
- **Should `web/src/components/Middle.tsx` be split into smaller, more focused modules?**
  _Cohesion score 0.1268939393939394 - nodes in this community are weakly interconnected._