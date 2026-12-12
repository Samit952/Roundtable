# Graph Report - Roundtable  (2026-12-12)

## Corpus Check
- 200 files · ~156,183 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 7 file(s) not represented in the graph (top: (none) 3, .jsonl 3, .zip 1)

## Summary
- 1994 nodes · 6004 edges · 86 communities (78 shown, 8 thin omitted)
- Extraction: 98% EXTRACTED · 2% INFERRED · 0% AMBIGUOUS · INFERRED: 148 edges (avg confidence: 0.85)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `b0020b02`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- checks.ts
- shared/types.ts
- github.ts
- cx
- web/src/components/ChatBar.tsx
- web/src/components/ui.tsx
- web/src/components/TaskDrawer.tsx
- prototype/package.json
- store.tsx
- Part A: What we are building
- web/vite.config.ts
- schemas.ts
- detect.ts
- starter.ts
- compilerOptions
- prototype/src/components/Dialogs.tsx
- which.ts
- TaskInfo
- fake-claude.mjs
- check.test.ts
- db/runs.ts
- web/src/components/flow/buildFlow.ts
- api/tasks.ts
- server/index.ts
- prototype/src/components/Middle.tsx
- ref_react
- ref_node_path
- useStore
- prototype/src/components/ui.tsx
- chair.ts
- chair.test.ts
- RunManager
- usage/limits.ts
- manager.test.ts
- web/src/components/Middle.tsx
- devDependencies
- app.ts
- compilerOptions
- readings.ts
- web/src/components/RightPanel.tsx
- SeatId
- web/src/components/ActionCard.tsx
- compilerOptions
- dependencies
- api/tables.ts
- notes.test.ts
- task-files.ts
- web/src/components/Dialogs.tsx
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
- manager.ts
- graphify-setup.sh
- CLAUDE.md
- @vitejs/plugin-react@^6.3.1
- TableInfo
- Props
- api/runs.ts
- allowScripts
- repository
- notifier.ts
- claude-bridge.ts
- db/tables.ts
- Part B: Step-by-step build guide
- ApiError
- Roundtable
- WakeDetector
- git/issues.ts
- api/usage.test.ts
- service.ts
- check.ts
- Roundtable: the plan

## God Nodes (most connected - your core abstractions)
1. `TaskInfo` - 52 edges
2. `redactSecrets()` - 49 edges
3. `cx()` - 49 edges
4. `SeatId` - 48 edges
5. `TableInfo` - 46 edges
6. `EventBus` - 43 edges
7. `RunManager` - 43 edges
8. `vitest` - 42 edges
9. `getTask()` - 42 edges
10. `getTable()` - 39 edges

## Surprising Connections (you probably didn't know these)
- `Step 10. Usage meters, alerts, limit fallback ✅ done` --references--> `LimitService`  [INFERRED]
  PLAN.md → server/usage/limits.ts
- `A8. The Chair: planning and the check loop` --references--> `assignableSeats()`  [INFERRED]
  PLAN.md → server/chair/chair.ts
- `The seam (where the real backend plugs in)` --references--> `useStore()`  [INFERRED]
  prototype/README.md → prototype/src/state/store.tsx
- `The seam (where the real backend plugs in)` --references--> `useDerived()`  [INFERRED]
  prototype/README.md → prototype/src/state/store.tsx
- `contextMarkdown()` --calls--> `seatLabel()`  [EXTRACTED]
  server/runs/task-files.ts → shared/types.ts

## Import Cycles
- None detected.

## Communities (86 total, 8 thin omitted)

### Community 0 - "checks.ts"
Cohesion: 0.26
Nodes (8): CheckRow, createCheck(), getCheck(), listChecks(), parseList(), pendingFeedback(), toCheck(), CheckInfo

### Community 1 - "shared/types.ts"
Cohesion: 0.10
Nodes (25): ApiError, ApprovePlanRequest, ChatRequest, CloneRequest, ConnectRequest, CreateNoteRequest, CreateTaskRequest, FeedbackRequest (+17 more)

### Community 2 - "github.ts"
Cohesion: 0.12
Nodes (26): say(), baseRef(), bodyFile(), branchDiff(), CiState, ciState(), commitsAheadOf(), DIFF_PER_FILE (+18 more)

### Community 3 - "cx"
Cohesion: 0.09
Nodes (41): App(), Session, Message(), seg(), Mark(), readTheme(), Shell(), Theme (+33 more)

### Community 4 - "web/src/components/ChatBar.tsx"
Cohesion: 0.12
Nodes (22): parseChat(), FillTask, PlanModel, PlanTask, refresh(), useApprovePlan(), useCancelPlan(), useFill() (+14 more)

### Community 5 - "web/src/components/ui.tsx"
Cohesion: 0.15
Nodes (16): TaskState, useChat(), FillBar(), Props, subline(), TaskCard(), Size, Variant (+8 more)

### Community 6 - "web/src/components/TaskDrawer.tsx"
Cohesion: 0.10
Nodes (31): Checker, formatTime(), queuedText(), roundText(), StateChip(), CHECKER_NAMES, CheckHistory(), message() (+23 more)

### Community 7 - "prototype/package.json"
Cohesion: 0.07
Nodes (38): dependencies, @fontsource-variable/inter@^5.3.1, @fontsource-variable/jetbrains-mono@^5.3.1, lucide-react@^1.90.0, react@^19.3.1, react-dom@^19.3.1, @xyflow/react@^13.1.0, description (+30 more)

### Community 8 - "store.tsx"
Cohesion: 0.08
Nodes (34): alerts, chat, fakePlanFor(), liveLogScript, notes, otherTables, seats, table (+26 more)

### Community 9 - "Part A: What we are building"
Cohesion: 0.13
Nodes (15): A10. Usage meters and alerts, A11. Notifications, A12. Git and GitHub, A13. Sleep, lid closed, restarts, A14. Safety rules (non-negotiable), A15. How it's built, A1. The idea in one paragraph, A2. Goals for v1 (+7 more)

### Community 11 - "schemas.ts"
Cohesion: 0.10
Nodes (25): ChairContext, CheckRequest, acceptance, Checked, checkFill(), checkPlan(), checkSchema, CheckVerdict (+17 more)

### Community 12 - "detect.ts"
Cohesion: 0.11
Nodes (22): CheckDef, CHECKS, COMMAND_FIXES, detectAgy(), detectClaude(), detectCodex(), detectGh(), detectGit() (+14 more)

### Community 13 - "starter.ts"
Cohesion: 0.22
Nodes (5): StartOptions, CheckHooks, LimitGate, makeStarter(), RunInfo

### Community 14 - "compilerOptions"
Cohesion: 0.07
Nodes (26): compilerOptions, noEmit, outDir, rootDir, sourceMap, exclude, extends, include (+18 more)

### Community 15 - "prototype/src/components/Dialogs.tsx"
Cohesion: 0.36
Nodes (9): HelpDialog(), NewTaskDialog(), reset(), submit(), Row(), SettingsDialog(), seg(), Dialog() (+1 more)

### Community 16 - "which.ts"
Cohesion: 0.15
Nodes (22): CommandResult, installIfNeeded(), MAX_CHECK_OUTPUT, runShell(), tailOf(), findAgy(), findCodex(), systemProbe() (+14 more)

### Community 17 - "TaskInfo"
Cohesion: 0.12
Nodes (17): runsApi(), CheckLoop, say(), stopped(), say(), say(), setVerdict(), getRun() (+9 more)

### Community 19 - "check.test.ts"
Cohesion: 0.07
Nodes (23): prBody(), app, bus, checks, ciRuns, dataDir, db, fakeGh() (+15 more)

### Community 20 - "db/runs.ts"
Cohesion: 0.12
Nodes (25): id, MAX_NOTE, noteBody, notesApi(), addNote(), addRunError(), asSeat(), AUTOMATIC_SEATS_SQL (+17 more)

### Community 21 - "web/src/components/flow/buildFlow.ts"
Cohesion: 0.14
Nodes (17): buildTaskFlow(), add(), handlePositions(), labelBgStyle, labelStyle, place(), StepData, StepFields (+9 more)

### Community 22 - "api/tasks.ts"
Cohesion: 0.07
Nodes (32): acceptance, createBody, dependsOn, details, firstIssue(), HEARTBEAT_MS, id, NO_RUNS (+24 more)

### Community 23 - "server/index.ts"
Cohesion: 0.06
Nodes (44): createRun(), setRunSession(), claudeLimits(), DEMO_PARTS, DEMO_PORT, DEMO_TABLE, demoAgyUsage(), demoChairCall() (+36 more)

### Community 24 - "prototype/src/components/Middle.tsx"
Cohesion: 0.18
Nodes (24): App(), MobileTab, Shell(), ChatBar(), Toasts(), DrawerTab, kindColor, LiveLog() (+16 more)

### Community 25 - "ref_react"
Cohesion: 0.14
Nodes (19): buildPlanFlow(), buildTaskFlow(), add(), handlePositions(), place(), stateWord(), StepData, StepFields (+11 more)

### Community 26 - "ref_node_path"
Cohesion: 0.09
Nodes (27): better-sqlite3, vitest, app, db, fakeCheck, headers, root, token (+19 more)

### Community 27 - "useStore"
Cohesion: 0.32
Nodes (19): ActionCard(), ApprovalCard(), DoneCard(), FailedCard(), HandoffCard(), HandsOnCard(), LimitCard(), ReviewCard() (+11 more)

### Community 28 - "prototype/src/components/ui.tsx"
Cohesion: 0.15
Nodes (16): mentions, subline(), TaskCard(), TaskList(), GithubMark(), Meter(), Size, Variant (+8 more)

### Community 29 - "chair.ts"
Cohesion: 0.11
Nodes (27): A8. The Chair: planning and the check loop, approveBody, chatApi(), chatBody, fillBody, firstIssue(), id, assignableSeats() (+19 more)

### Community 30 - "chair.test.ts"
Cohesion: 0.10
Nodes (17): app, askGoal(), bus, chair, dataDir, db, dispatcher, fixtures (+9 more)

### Community 31 - "RunManager"
Cohesion: 0.12
Nodes (7): addRunEvent(), endRun(), moveTaskIf(), setRunPid(), RunManager, SeatDriver, StartableSeat

### Community 32 - "usage/limits.ts"
Cohesion: 0.15
Nodes (20): activeAlerts(), addAlert(), AlertRow, cleanLevels(), DEFAULT_ALERT_LEVELS, dismissAlert(), dismissOutAlerts(), ensureRow() (+12 more)

### Community 33 - "manager.test.ts"
Cohesion: 0.08
Nodes (21): children, env, root, token, limitEvidence(), agyFixture, bus, codexFixture (+13 more)

### Community 34 - "web/src/components/Middle.tsx"
Cohesion: 0.15
Nodes (23): @tanstack/react-query, api, CheckingNote(), ChatBar(), buildPlanFlow(), depthOf(), StepFlow(), LiveLog() (+15 more)

### Community 35 - "devDependencies"
Cohesion: 0.10
Nodes (20): devDependencies, eslint@^10.16.0, tailwindcss@^4.3.5, @tailwindcss/vite@^4.3.5, tsx@^4.23.15, @types/better-sqlite3@^9.6.0, @types/node@^26.6.11, @types/react-dom@^19.3.0 (+12 more)

### Community 36 - "app.ts"
Cohesion: 0.07
Nodes (40): hono, id, issuesApi(), app, bus, db, headers, notifier (+32 more)

### Community 37 - "compilerOptions"
Cohesion: 0.12
Nodes (16): compilerOptions, isolatedModules, jsx, lib, module, moduleResolution, noEmit, noFallthroughCasesInSwitch (+8 more)

### Community 38 - "readings.ts"
Cohesion: 0.24
Nodes (18): agyUsage(), fullest(), Bucket, clampPct(), claudeStatusUsage(), one(), claudeUsage(), one() (+10 more)

### Community 39 - "web/src/components/RightPanel.tsx"
Cohesion: 0.23
Nodes (15): agentsText(), Alerts(), LimitRow(), Notes(), RETURN_TIMES, RightPanel(), SeatCard(), Seats() (+7 more)

### Community 40 - "SeatId"
Cohesion: 0.25
Nodes (6): depsOf(), getTask(), server, LimitService, whenText(), SeatId

### Community 41 - "web/src/components/ActionCard.tsx"
Cohesion: 0.15
Nodes (35): ActionCard(), ApprovalCard(), Card(), DoneCard(), FailedCard(), highestUse(), LimitCard(), ReviewCard() (+27 more)

### Community 42 - "compilerOptions"
Cohesion: 0.12
Nodes (16): compilerOptions, allowImportingTsExtensions, isolatedModules, jsx, lib, module, moduleResolution, noEmit (+8 more)

### Community 43 - "dependencies"
Cohesion: 0.11
Nodes (18): dependencies, better-sqlite3@^13.2.0, @fontsource-variable/inter@^5.3.1, @fontsource-variable/jetbrains-mono@^5.3.1, hono@^5.0.0, @hono/node-server@^2.1.11, lucide-react@^1.90.0, react@^19.3.1 (+10 more)

### Community 44 - "api/tables.ts"
Cohesion: 0.15
Nodes (13): ApiDeps, cloneBody, connect(), connectBody, firstIssue(), folderPath, tablesApi(), updateBody (+5 more)

### Community 45 - "notes.test.ts"
Cohesion: 0.14
Nodes (15): app, bus, db, fakeCheck, folder, headers, root, token (+7 more)

### Community 46 - "task-files.ts"
Cohesion: 0.12
Nodes (24): INTERRUPTED_TEXT, BusyTask, FIXED_PROMPT, NoteLine, agyArgs(), agyPermissions(), agySettings(), escapeRegex() (+16 more)

### Community 47 - "web/src/components/Dialogs.tsx"
Cohesion: 0.11
Nodes (20): ChatParse, quickDraft(), SEAT_ALIASES, TITLE_WORDS, titleFrom(), SEAT_INFO, HelpDialog(), LIMIT_HINTS (+12 more)

### Community 48 - "code-map.yml"
Cohesion: 0.08
Nodes (23): concurrency, cancel-in-progress, group, jobs, rebuild, name, on, push (+15 more)

### Community 49 - "Welcome.tsx"
Cohesion: 0.15
Nodes (16): CHAIR_SEATS, ChairSeat, ConnectResponse, SeatConfig, ChairStep(), ConnectedTable(), ConnectStep(), handle() (+8 more)

### Community 50 - "package.json"
Cohesion: 0.14
Nodes (13): bugs, url, description, @types/react@^19.3.3, engines, node, homepage, @types/react (+5 more)

### Community 51 - "EventBus"
Cohesion: 0.12
Nodes (13): body, powerApi(), EventBus, encodeCommand(), getKeepAwake(), HelperCommand, helperCommand(), KeepAwake (+5 more)

### Community 52 - "redactSecrets"
Cohesion: 0.09
Nodes (30): SeatParser, AgyStreamParser, isObj(), Json, num(), shortPath(), parseAll(), ClaudeResult (+22 more)

### Community 53 - "components/Workflow.tsx"
Cohesion: 0.12
Nodes (19): AnyNode, FitOnCountChange(), nodeTypes, PreviewNode, PreviewNodeData, PreviewNodeView(), Props, TaskNode (+11 more)

### Community 54 - "limit-rules.ts"
Cohesion: 0.17
Nodes (14): SavedOut, DueAlert, dueAlerts(), isLimitText(), limitResetFromText(), pickMoveSeat(), seatOut(), none (+6 more)

### Community 55 - "worktrees.ts"
Cohesion: 0.14
Nodes (29): cloneRepo(), git(), gitBinary(), GitError, githubRepoFromRemote(), initRepo(), inspectFolder(), lastLines() (+21 more)

### Community 56 - "prompts.ts"
Cohesion: 0.30
Nodes (14): checkPrompt(), fillPrompt(), finish(), HOW_TO_PLAN, notesSection(), planPrompt(), projectSection(), Retry (+6 more)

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

### Community 64 - "manager.ts"
Cohesion: 0.10
Nodes (23): resumeStreak(), runBaseSha(), setRunChanges(), commitsAhead(), headSha(), Active, AfterRun, fallbackNote() (+15 more)

### Community 66 - "CLAUDE.md"
Cohesion: 0.33
Nodes (5): Code map (read this first), Commands (once Step 1 exists), How we work, Rules, What this is

### Community 68 - "TableInfo"
Cohesion: 0.21
Nodes (7): Chair, ChairError, addMessage(), movePlan(), ChatMessage, PlanInfo, TableInfo

### Community 70 - "api/runs.ts"
Cohesion: 0.18
Nodes (10): zod@^4.6.7, zod, after, feedbackBody, id, startBody, RunEventsResponse, StartTaskResponse (+2 more)

### Community 71 - "allowScripts"
Cohesion: 0.67
Nodes (3): allowScripts, better-sqlite3, esbuild@0.28.2

### Community 72 - "repository"
Cohesion: 0.67
Nodes (3): repository, type, url

### Community 73 - "notifier.ts"
Cohesion: 0.10
Nodes (25): body, notifyApi(), cleanServer(), DEFAULT_NTFY_SERVER, defaults(), getNotifySettings(), newTopic(), NotifyPatch (+17 more)

### Community 74 - "claude-bridge.ts"
Cohesion: 0.14
Nodes (11): BRIDGE_SCRIPT, BridgeError, BridgeOptions, ClaudeBridge, claudeSettingsPath(), q(), State, StatusLine (+3 more)

### Community 75 - "db/tables.ts"
Cohesion: 0.09
Nodes (33): Dispatcher, readyToStart(), asLimitRule(), createTable(), findByPath(), getTable(), isChair(), listTables() (+25 more)

### Community 77 - "Part B: Step-by-step build guide"
Cohesion: 0.11
Nodes (18): How to work through this (and save usage), Part B: Step-by-step build guide, Step 0. Your computer (once, about 15 minutes), Step 10. Usage meters, alerts, limit fallback ✅ done, Step 11. Phone notifications ✅ done, Step 12. GitHub Issues sync ✅ done, Step 13. Sleep, wake, and restarts ✅ done, Step 14. Polish and first impression ✅ done (+10 more)

### Community 79 - "Roundtable"
Cohesion: 0.22
Nodes (9): Demo mode, FAQ, For developers, Install (about 5 minutes, Windows), Roundtable, Safety, Settings worth knowing, The seats (+1 more)

### Community 81 - "WakeDetector"
Cohesion: 0.16
Nodes (3): shutdown(), WakeDetector, WakeDetectorOptions

### Community 82 - "git/issues.ts"
Cohesion: 0.14
Nodes (12): issueBody(), IssueSync, IssueSyncOptions, Json, LABEL_COLORS, LinkRow, MADE_BY, parse() (+4 more)

### Community 84 - "api/usage.test.ts"
Cohesion: 0.09
Nodes (21): firstIssue(), id, levels, limitBody, moveBody, seat, settingsBody, app (+13 more)

### Community 85 - "service.ts"
Cohesion: 0.16
Nodes (10): DEFAULT_STOP_AT, codexSessionsDir(), findCodexRollout(), readCodexTokenLines(), subdirs(), rereset(), STOP_AT, UsageOptions (+2 more)

### Community 87 - "check.ts"
Cohesion: 0.15
Nodes (16): CheckLoopOptions, CONFLICT_FEEDBACK, conflictFeedback(), MAX_CONFLICT_FIXES, POLL_MS, CHAIR_PROMPT, ChairAnswer, ChairCall (+8 more)

### Community 88 - "Roundtable: the plan"
Cohesion: 0.33
Nodes (3): Part C: Later, Part D: Open questions (fill in during the build), Roundtable: the plan

## Knowledge Gaps
- **8 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `TaskInfo` connect `TaskInfo` to `shared/types.ts`, `github.ts`, `cx`, `web/src/components/ChatBar.tsx`, `web/src/components/ui.tsx`, `web/src/components/TaskDrawer.tsx`, `schemas.ts`, `starter.ts`, `check.test.ts`, `web/src/components/flow/buildFlow.ts`, `api/tasks.ts`, `chair.ts`, `chair.test.ts`, `RunManager`, `manager.test.ts`, `web/src/components/Middle.tsx`, `app.ts`, `web/src/components/RightPanel.tsx`, `web/src/components/ActionCard.tsx`, `task-files.ts`, `web/src/components/Dialogs.tsx`, `components/Workflow.tsx`, `worktrees.ts`, `prompts.ts`, `manager.ts`, `TableInfo`, `api/runs.ts`, `notifier.ts`, `db/tables.ts`, `git/issues.ts`, `api/usage.test.ts`, `check.ts`?**
  _High betweenness centrality (0.046) - this node is a cross-community bridge._
- **Should `shared/types.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.10256410256410256 - nodes in this community are weakly interconnected._
- **Why does `vitest` connect `ref_node_path` to `github.ts`, `schemas.ts`, `detect.ts`, `which.ts`, `check.test.ts`, `api/tasks.ts`, `server/index.ts`, `chair.test.ts`, `manager.test.ts`, `devDependencies`, `app.ts`, `readings.ts`, `web/src/components/ActionCard.tsx`, `notes.test.ts`, `task-files.ts`, `web/src/components/Dialogs.tsx`, `package.json`, `EventBus`, `redactSecrets`, `components/Workflow.tsx`, `limit-rules.ts`, `worktrees.ts`, `qr.ts`, `manager.ts`, `notifier.ts`, `claude-bridge.ts`, `db/tables.ts`, `WakeDetector`, `api/usage.test.ts`?**
  _High betweenness centrality (0.041) - this node is a cross-community bridge._
- **Should `github.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.11724137931034483 - nodes in this community are weakly interconnected._
- **Why does `better-sqlite3` connect `ref_node_path` to `checks.ts`, `db/runs.ts`, `api/tasks.ts`, `server/index.ts`, `chair.ts`, `usage/limits.ts`, `app.ts`, `dependencies`, `api/tables.ts`, `package.json`, `EventBus`, `manager.ts`, `api/runs.ts`, `notifier.ts`, `db/tables.ts`, `git/issues.ts`, `api/usage.test.ts`, `service.ts`, `check.ts`?**
  _High betweenness centrality (0.030) - this node is a cross-community bridge._
- **Should `cx` be split into smaller, more focused modules?**
  _Cohesion score 0.08780841799709724 - nodes in this community are weakly interconnected._
- **Should `web/src/components/ChatBar.tsx` be split into smaller, more focused modules?**
  _Cohesion score 0.11822660098522167 - nodes in this community are weakly interconnected._