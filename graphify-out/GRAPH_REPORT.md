# Graph Report - Roundtable  (2026-12-12)

## Corpus Check
- 198 files · ~152,419 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 7 file(s) not represented in the graph (top: (none) 3, .jsonl 3, .zip 1)

## Summary
- 1973 nodes · 5908 edges · 83 communities (76 shown, 7 thin omitted)
- Extraction: 98% EXTRACTED · 2% INFERRED · 0% AMBIGUOUS · INFERRED: 147 edges (avg confidence: 0.85)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `5df38845`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- .check
- shared/types.ts
- github.ts
- TablePage.tsx
- web/src/components/ChatBar.tsx
- cx
- api.ts
- prototype/package.json
- store.tsx
- Part A: What we are building
- web/vite.config.ts
- schemas.ts
- detect.ts
- RunError
- compilerOptions
- prototype/src/components/Dialogs.tsx
- which.ts
- CheckLoop
- ref_node_fs
- check.test.ts
- db/runs.ts
- ref_react
- db/tasks.ts
- server/index.ts
- prototype/src/components/Middle.tsx
- prototype/src/components/flow/buildFlow.ts
- ref_node_path
- useStore
- prototype/src/components/ui.tsx
- plans.ts
- chair.test.ts
- RunManager
- check.ts
- manager.test.ts
- web/src/components/Middle.tsx
- devDependencies
- tables.test.ts
- compilerOptions
- .assignable
- web/src/components/RightPanel.tsx
- SeatId
- web/src/components/Dialogs.tsx
- compilerOptions
- dependencies
- RunManagerOptions
- notes.test.ts
- manager.ts
- TaskForm.tsx
- code-map.yml
- Welcome.tsx
- package.json
- EventBus
- redactSecrets
- components/Workflow.tsx
- worktrees.ts
- dev.ts
- qr.ts
- Code map (Graphify)
- scripts
- eslint.config.js
- AGENTS.md
- Roundtable prototype
- resume.ts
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
- db/tables.ts
- Part B: Step-by-step build guide
- app.ts
- Roundtable
- WakeDetector
- git/issues.ts
- api/usage.test.ts
- chair.ts
- runner.ts
- Roundtable: the plan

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
- `Step 10. Usage meters, alerts, limit fallback ✅ done` --references--> `LimitService`  [INFERRED]
  PLAN.md → server/usage/limits.ts
- `A8. The Chair: planning and the check loop` --references--> `assignableSeats()`  [INFERRED]
  PLAN.md → server/chair/chair.ts
- `The seam (where the real backend plugs in)` --references--> `useStore()`  [INFERRED]
  prototype/README.md → prototype/src/state/store.tsx
- `The seam (where the real backend plugs in)` --references--> `useDerived()`  [INFERRED]
  prototype/README.md → prototype/src/state/store.tsx
- `notesSection()` --calls--> `seatLabel()`  [EXTRACTED]
  server/chair/prompts.ts → shared/types.ts

## Import Cycles
- None detected.

## Communities (83 total, 7 thin omitted)

### Community 0 - ".check"
Cohesion: 0.21
Nodes (11): say(), stopped(), CheckRow, createCheck(), getCheck(), listChecks(), parseList(), pendingFeedback() (+3 more)

### Community 1 - "shared/types.ts"
Cohesion: 0.06
Nodes (37): zod@^4.6.7, zod, id, MAX_NOTE, noteBody, after, feedbackBody, id (+29 more)

### Community 2 - "github.ts"
Cohesion: 0.12
Nodes (25): say(), baseRef(), bodyFile(), branchDiff(), CiState, ciState(), commitsAheadOf(), DIFF_PER_FILE (+17 more)

### Community 3 - "TablePage.tsx"
Cohesion: 0.09
Nodes (36): App(), Session, Message(), Mark(), readTheme(), Shell(), Theme, ThemeButton() (+28 more)

### Community 4 - "web/src/components/ChatBar.tsx"
Cohesion: 0.10
Nodes (28): parseChat(), FillTask, Plan, PLAN_MODELS, PlanModel, PlanTask, refresh(), useApprovePlan() (+20 more)

### Community 5 - "cx"
Cohesion: 0.09
Nodes (39): SEAT_INFO, seatLabel(), useFill(), queuedText(), roundText(), StateChip(), seg(), Changes() (+31 more)

### Community 6 - "api.ts"
Cohesion: 0.12
Nodes (33): @tanstack/react-query, AgentsResponse, ChatReply, CreateTaskRequest, RunEvent, TableInfo, TaskInfo, UpdateTableRequest (+25 more)

### Community 7 - "prototype/package.json"
Cohesion: 0.07
Nodes (38): dependencies, @fontsource-variable/inter@^5.3.1, @fontsource-variable/jetbrains-mono@^5.3.1, lucide-react@^1.90.0, react@^19.3.1, react-dom@^19.3.1, @xyflow/react@^13.1.0, description (+30 more)

### Community 8 - "store.tsx"
Cohesion: 0.08
Nodes (36): alerts, chat, fakePlanFor(), liveLogScript, notes, otherTables, seats, table (+28 more)

### Community 9 - "Part A: What we are building"
Cohesion: 0.13
Nodes (15): A10. Usage meters and alerts, A11. Notifications, A12. Git and GitHub, A13. Sleep, lid closed, restarts, A14. Safety rules (non-negotiable), A15. How it's built, A1. The idea in one paragraph, A2. Goals for v1 (+7 more)

### Community 11 - "schemas.ts"
Cohesion: 0.11
Nodes (22): ChairContext, acceptance, checkFill(), checkPlan(), checkSchema, describeIssues(), extractJson(), fillSchema (+14 more)

### Community 12 - "detect.ts"
Cohesion: 0.08
Nodes (34): CheckDef, CHECKS, COMMAND_FIXES, detectAgy(), detectAll(), detectClaude(), detectCodex(), detectGh() (+26 more)

### Community 13 - "RunError"
Cohesion: 0.15
Nodes (6): settle(), waitFor(), checkStart(), RunError, CheckHooks, LimitGate

### Community 14 - "compilerOptions"
Cohesion: 0.07
Nodes (26): compilerOptions, noEmit, outDir, rootDir, sourceMap, exclude, extends, include (+18 more)

### Community 15 - "prototype/src/components/Dialogs.tsx"
Cohesion: 0.19
Nodes (9): HelpDialog(), NewTaskDialog(), reset(), submit(), Row(), SettingsDialog(), seg(), Dialog() (+1 more)

### Community 16 - "which.ts"
Cohesion: 0.14
Nodes (23): CommandResult, installIfNeeded(), MAX_CHECK_OUTPUT, runShell(), tailOf(), findCodex(), systemProbe(), pickFolder() (+15 more)

### Community 17 - "CheckLoop"
Cohesion: 0.16
Nodes (6): runsApi(), CheckLoop, say(), prBody(), Starter, CheckInfo

### Community 18 - "ref_node_fs"
Cohesion: 0.17
Nodes (9): devTokenFile(), loadDevToken(), dirs, answers, [answersFile, ...args], dir, [fixture, mode, ...args], lines (+1 more)

### Community 19 - "check.test.ts"
Cohesion: 0.08
Nodes (19): app, bus, checks, ciRuns, dataDir, db, fakeGh(), fixtures (+11 more)

### Community 20 - "db/runs.ts"
Cohesion: 0.08
Nodes (39): notesApi(), addNote(), addRunError(), asSeat(), createRun(), deleteNote(), getRun(), latestNotes() (+31 more)

### Community 21 - "ref_react"
Cohesion: 0.12
Nodes (19): RunInfo, STATE_LABELS, buildTaskFlow(), add(), handlePositions(), labelBgStyle, labelStyle, place() (+11 more)

### Community 22 - "db/tasks.ts"
Cohesion: 0.06
Nodes (40): acceptance, createBody, dependsOn, details, firstIssue(), HEARTBEAT_MS, id, NO_RUNS (+32 more)

### Community 23 - "server/index.ts"
Cohesion: 0.07
Nodes (40): setRunSession(), claudeLimits(), DEMO_PARTS, DEMO_PORT, DEMO_TABLE, demoAgyUsage(), demoChairCall(), demoCheck() (+32 more)

### Community 24 - "prototype/src/components/Middle.tsx"
Cohesion: 0.18
Nodes (24): App(), MobileTab, Shell(), ChatBar(), Toasts(), DrawerTab, kindColor, LiveLog() (+16 more)

### Community 25 - "prototype/src/components/flow/buildFlow.ts"
Cohesion: 0.15
Nodes (18): buildPlanFlow(), buildTaskFlow(), add(), handlePositions(), place(), stateWord(), StepData, StepFields (+10 more)

### Community 26 - "ref_node_path"
Cohesion: 0.15
Nodes (14): vitest, openDb(), loadMigrations(), migrate(), Migration, A15_TABLES, Call, fakeGh() (+6 more)

### Community 27 - "useStore"
Cohesion: 0.32
Nodes (19): ActionCard(), ApprovalCard(), DoneCard(), FailedCard(), HandoffCard(), HandsOnCard(), LimitCard(), ReviewCard() (+11 more)

### Community 28 - "prototype/src/components/ui.tsx"
Cohesion: 0.16
Nodes (15): mentions, subline(), TaskCard(), TaskList(), GithubMark(), Meter(), Size, Variant (+7 more)

### Community 29 - "plans.ts"
Cohesion: 0.13
Nodes (21): approveBody, chatApi(), chatBody, fillBody, firstIssue(), id, addMessage(), latestMessages() (+13 more)

### Community 30 - "chair.test.ts"
Cohesion: 0.10
Nodes (17): app, askGoal(), bus, chair, dataDir, db, dispatcher, fixtures (+9 more)

### Community 31 - "RunManager"
Cohesion: 0.12
Nodes (7): addRunEvent(), endRun(), moveTaskIf(), setRunPid(), RunManager, SeatDriver, StartableSeat

### Community 32 - "check.ts"
Cohesion: 0.24
Nodes (7): CheckLoopOptions, POLL_MS, CheckRequest, CheckVerdict, readCheckAnswer(), isAutomaticSeat(), isSeatId()

### Community 33 - "manager.test.ts"
Cohesion: 0.10
Nodes (20): logText(), listRunEvents(), taskWorktree(), limitEvidence(), agyFixture, bus, codexFixture, dataDir (+12 more)

### Community 34 - "web/src/components/Middle.tsx"
Cohesion: 0.14
Nodes (25): formatTime(), ChatBar(), buildPlanFlow(), depthOf(), StepFlow(), LiveLog(), Middle(), Overview() (+17 more)

### Community 35 - "devDependencies"
Cohesion: 0.10
Nodes (20): devDependencies, eslint@^10.16.0, tailwindcss@^4.3.5, @tailwindcss/vite@^4.3.5, tsx@^4.23.15, @types/better-sqlite3@^9.6.0, @types/node@^26.6.11, @types/react-dom@^19.3.0 (+12 more)

### Community 36 - "tables.test.ts"
Cohesion: 0.07
Nodes (28): app, bus, db, headers, notifier, posted, token, app (+20 more)

### Community 37 - "compilerOptions"
Cohesion: 0.12
Nodes (16): compilerOptions, isolatedModules, jsx, lib, module, moduleResolution, noEmit, noFallthroughCasesInSwitch (+8 more)

### Community 38 - ".assignable"
Cohesion: 0.50
Nodes (3): A8. The Chair: planning and the check loop, assignableSeats(), enabledSeats()

### Community 39 - "web/src/components/RightPanel.tsx"
Cohesion: 0.23
Nodes (15): agentsText(), Alerts(), LimitRow(), Notes(), RETURN_TIMES, RightPanel(), SeatCard(), Seats() (+7 more)

### Community 40 - "SeatId"
Cohesion: 0.06
Nodes (56): activeAlerts(), addAlert(), AlertRow, cleanLevels(), DEFAULT_ALERT_LEVELS, DEFAULT_STOP_AT, dismissAlert(), dismissOutAlerts() (+48 more)

### Community 41 - "web/src/components/Dialogs.tsx"
Cohesion: 0.18
Nodes (27): StartControls(), TodoCard(), HelpDialog(), IssuesSyncRow(), LIMIT_HINTS, MODEL_NAMES, NewTaskBody(), NewTaskDialog() (+19 more)

### Community 42 - "compilerOptions"
Cohesion: 0.12
Nodes (16): compilerOptions, allowImportingTsExtensions, isolatedModules, jsx, lib, module, moduleResolution, noEmit (+8 more)

### Community 43 - "dependencies"
Cohesion: 0.11
Nodes (18): dependencies, better-sqlite3@^13.2.0, @fontsource-variable/inter@^5.3.1, @fontsource-variable/jetbrains-mono@^5.3.1, hono@^5.0.0, @hono/node-server@^2.1.11, lucide-react@^1.90.0, react@^19.3.1 (+10 more)

### Community 45 - "notes.test.ts"
Cohesion: 0.16
Nodes (13): app, bus, db, fakeCheck, folder, headers, root, token (+5 more)

### Community 46 - "manager.ts"
Cohesion: 0.10
Nodes (32): Active, AfterRun, fallbackNote(), Interruption, LimitHook, RecoveredRun, Resumer, StartOptions (+24 more)

### Community 47 - "TaskForm.tsx"
Cohesion: 0.17
Nodes (11): ChatParse, quickDraft(), SEAT_ALIASES, TITLE_WORDS, titleFrom(), SeatConfig, Props, seatOptionText() (+3 more)

### Community 48 - "code-map.yml"
Cohesion: 0.08
Nodes (23): concurrency, cancel-in-progress, group, jobs, rebuild, name, on, push (+15 more)

### Community 49 - "Welcome.tsx"
Cohesion: 0.16
Nodes (15): CHAIR_SEATS, ChairSeat, ConnectResponse, ChairStep(), ConnectedTable(), ConnectStep(), handle(), submit() (+7 more)

### Community 50 - "package.json"
Cohesion: 0.14
Nodes (13): bugs, url, description, @types/react@^19.3.3, engines, node, homepage, @types/react (+5 more)

### Community 51 - "EventBus"
Cohesion: 0.12
Nodes (13): body, powerApi(), EventBus, encodeCommand(), getKeepAwake(), HelperCommand, helperCommand(), KeepAwake (+5 more)

### Community 52 - "redactSecrets"
Cohesion: 0.07
Nodes (41): checkPrompt(), fillPrompt(), finish(), HOW_TO_PLAN, notesSection(), planPrompt(), projectSection(), retrySection() (+33 more)

### Community 53 - "components/Workflow.tsx"
Cohesion: 0.12
Nodes (19): AnyNode, FitOnCountChange(), nodeTypes, PreviewNode, PreviewNodeData, PreviewNodeView(), Props, TaskNode (+11 more)

### Community 55 - "worktrees.ts"
Cohesion: 0.15
Nodes (28): cloneRepo(), git(), gitBinary(), GitError, githubRepoFromRemote(), initRepo(), inspectFolder(), lastLines() (+20 more)

### Community 56 - "dev.ts"
Cohesion: 0.22
Nodes (6): children, env, root, token, dataDir(), openBrowser()

### Community 57 - "qr.ts"
Cohesion: 0.12
Nodes (22): addEccAndInterleave(), alignmentPositions(), applyMask(), BLOCKS_M, dataCodewords(), drawCodewords(), drawFinder(), drawFormatBits() (+14 more)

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

### Community 68 - "Chair"
Cohesion: 0.21
Nodes (6): Chair, ChairError, Retry, Checked, ChatMessage, PlanInfo

### Community 71 - "allowScripts"
Cohesion: 0.67
Nodes (3): allowScripts, better-sqlite3, esbuild@0.28.2

### Community 72 - "repository"
Cohesion: 0.67
Nodes (3): repository, type, url

### Community 73 - "notifier.ts"
Cohesion: 0.10
Nodes (27): body, notifyApi(), cleanServer(), DEFAULT_NTFY_SERVER, defaults(), getNotifySettings(), newTopic(), NotifyPatch (+19 more)

### Community 74 - "claude-bridge.ts"
Cohesion: 0.16
Nodes (10): BRIDGE_SCRIPT, BridgeError, BridgeOptions, ClaudeBridge, claudeSettingsPath(), q(), State, StatusLine (+2 more)

### Community 75 - "db/tables.ts"
Cohesion: 0.10
Nodes (25): ApiDeps, cloneBody, connect(), connectBody, firstIssue(), folderPath, tablesApi(), updateBody (+17 more)

### Community 77 - "Part B: Step-by-step build guide"
Cohesion: 0.11
Nodes (18): How to work through this (and save usage), Part B: Step-by-step build guide, Step 0. Your computer (once, about 15 minutes), Step 10. Usage meters, alerts, limit fallback ✅ done, Step 11. Phone notifications ✅ done, Step 12. GitHub Issues sync ✅ done, Step 13. Sleep, wake, and restarts ✅ done, Step 14. Polish and first impression ✅ done (+10 more)

### Community 78 - "app.ts"
Cohesion: 0.23
Nodes (12): hono, id, issuesApi(), firstIssue(), usageApi(), taskAction(), AppOptions, createApp() (+4 more)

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
Cohesion: 0.17
Nodes (9): app, bridge, bus, db, dir, headers, limits, token (+1 more)

### Community 85 - "chair.ts"
Cohesion: 0.08
Nodes (27): better-sqlite3, id, levels, limitBody, moveBody, seat, settingsBody, UsageApiDeps (+19 more)

### Community 87 - "runner.ts"
Cohesion: 0.20
Nodes (11): CHAIR_PROMPT, ChairAnswer, ChairCall, ChairCallInput, claudeChairCall(), isObj(), Json, readClaudeJson() (+3 more)

### Community 88 - "Roundtable: the plan"
Cohesion: 0.33
Nodes (3): Part C: Later, Part D: Open questions (fill in during the build), Roundtable: the plan

## Knowledge Gaps
- **7 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `TaskInfo` connect `api.ts` to `shared/types.ts`, `github.ts`, `TablePage.tsx`, `web/src/components/ChatBar.tsx`, `cx`, `schemas.ts`, `CheckLoop`, `check.test.ts`, `ref_react`, `db/tasks.ts`, `chair.test.ts`, `RunManager`, `check.ts`, `manager.test.ts`, `web/src/components/Middle.tsx`, `web/src/components/RightPanel.tsx`, `web/src/components/Dialogs.tsx`, `manager.ts`, `TaskForm.tsx`, `redactSecrets`, `components/Workflow.tsx`, `Chair`, `notifier.ts`, `db/tables.ts`, `app.ts`, `git/issues.ts`, `api/usage.test.ts`, `chair.ts`?**
  _High betweenness centrality (0.053) - this node is a cross-community bridge._
- **Should `shared/types.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.05897435897435897 - nodes in this community are weakly interconnected._
- **Why does `TableInfo` connect `api.ts` to `shared/types.ts`, `github.ts`, `TablePage.tsx`, `web/src/components/ChatBar.tsx`, `cx`, `schemas.ts`, `CheckLoop`, `db/runs.ts`, `check.ts`, `web/src/components/Middle.tsx`, `tables.test.ts`, `.assignable`, `web/src/components/RightPanel.tsx`, `web/src/components/Dialogs.tsx`, `notes.test.ts`, `manager.ts`, `TaskForm.tsx`, `Welcome.tsx`, `redactSecrets`, `Chair`, `db/tables.ts`, `app.ts`, `git/issues.ts`, `api/usage.test.ts`, `chair.ts`?**
  _High betweenness centrality (0.041) - this node is a cross-community bridge._
- **Should `github.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.1206896551724138 - nodes in this community are weakly interconnected._
- **Why does `LimitService` connect `SeatId` to `Part A: What we are building`, `Part B: Step-by-step build guide`, `app.ts`, `WakeDetector`, `api/usage.test.ts`, `chair.ts`, `server/index.ts`?**
  _High betweenness centrality (0.035) - this node is a cross-community bridge._
- **Should `TablePage.tsx` be split into smaller, more focused modules?**
  _Cohesion score 0.09371980676328502 - nodes in this community are weakly interconnected._
- **Should `web/src/components/ChatBar.tsx` be split into smaller, more focused modules?**
  _Cohesion score 0.09747899159663866 - nodes in this community are weakly interconnected._