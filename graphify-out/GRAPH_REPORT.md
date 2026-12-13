# Graph Report - Roundtable  (2026-12-13)

## Corpus Check
- 217 files · ~179,359 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 6 file(s) not represented in the graph (top: (none) 3, .jsonl 3)

## Summary
- 2200 nodes · 6785 edges · 96 communities (88 shown, 8 thin omitted)
- Extraction: 98% EXTRACTED · 2% INFERRED · 0% AMBIGUOUS · INFERRED: 163 edges (avg confidence: 0.85)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `22621dbd`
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
- runner.ts
- compilerOptions
- prototype/src/App.tsx
- routing/router.ts
- CheckLoop
- db/tables.ts
- check.test.ts
- manager.ts
- web/src/components/flow/buildFlow.ts
- db/tasks.ts
- server/index.ts
- cx
- prototype/src/components/Middle.tsx
- tables.test.ts
- useStore
- prototype/src/components/ui.tsx
- getTable
- chair.test.ts
- RunManager
- db/limits.ts
- manager.test.ts
- web/src/components/Middle.tsx
- devDependencies
- app.ts
- compilerOptions
- outcomes.ts
- web/src/components/RightPanel.tsx
- SeatId
- TaskInfo
- compilerOptions
- dependencies
- api/tables.ts
- models.ts
- agy.ts
- chair.ts
- code-map.yml
- Welcome.tsx
- package.json
- EventBus
- redactSecrets
- components/Workflow.tsx
- usage/limits.ts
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
- shared/chat.ts
- TableInfo
- PlanReview.tsx
- .feedback
- allowScripts
- repository
- notifier.ts
- claude-bridge.ts
- api/usage.test.ts
- task-files.ts
- Part B: Step-by-step build guide
- WakeDetector
- Roundtable
- web/vite.config.ts
- UsageService
- git/issues.ts
- api/usage.ts
- Routing data: what Roundtable records, and how to use it
- readings.ts
- starter.ts
- check.ts
- Roundtable: the plan
- service.ts
- Checklist.tsx
- Props
- Props
- ApiError
- Props
- typescript@^6.0.3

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
- `Step 10. Usage meters, alerts, limit fallback ✅ done` --references--> `LimitService`  [INFERRED]
  PLAN.md → server/usage/limits.ts
- `A5. The seats in v1, and how Roundtable reaches each one` --references--> `modelRefused()`  [INFERRED]
  PLAN.md → server/routing/router.ts
- `The seam (where the real backend plugs in)` --references--> `useStore()`  [INFERRED]
  prototype/README.md → prototype/src/state/store.tsx
- `The seam (where the real backend plugs in)` --references--> `useDerived()`  [INFERRED]
  prototype/README.md → prototype/src/state/store.tsx

## Import Cycles
- None detected.

## Communities (96 total, 8 thin omitted)

### Community 0 - "checks.ts"
Cohesion: 0.23
Nodes (9): CheckRow, createCheck(), getCheck(), listChecks(), parseList(), pendingFeedback(), setVerdict(), toCheck() (+1 more)

### Community 1 - "shared/types.ts"
Cohesion: 0.07
Nodes (39): id, MAX_NOTE, noteBody, after, feedbackBody, id, startBody, AgentsResponse (+31 more)

### Community 2 - "github.ts"
Cohesion: 0.12
Nodes (26): say(), baseRef(), bodyFile(), branchDiff(), CiState, ciState(), commitsAheadOf(), DIFF_PER_FILE (+18 more)

### Community 3 - "TablePage.tsx"
Cohesion: 0.10
Nodes (37): App(), Session, HelpDialog(), NewTaskDialog(), SettingsDialog(), Mark(), readTheme(), Shell() (+29 more)

### Community 4 - "web/src/components/ChatBar.tsx"
Cohesion: 0.22
Nodes (15): refresh(), useApprovePlan(), useCancelPlan(), useChat(), useFill(), useSendChat(), ChatBar(), ChatBarReady() (+7 more)

### Community 5 - "web/src/components/ui.tsx"
Cohesion: 0.12
Nodes (26): TaskState, roundText(), StateChip(), FillBar(), Props, subline(), TaskCard(), TaskList() (+18 more)

### Community 6 - "web/src/components/TaskDrawer.tsx"
Cohesion: 0.11
Nodes (29): formatTime(), queuedText(), CheckHistory(), message(), verdictText(), count(), FILE_STATUS, RunDetail() (+21 more)

### Community 7 - "prototype/package.json"
Cohesion: 0.07
Nodes (38): dependencies, @fontsource-variable/inter@^5.3.1, @fontsource-variable/jetbrains-mono@^5.3.1, lucide-react@^1.90.0, react@^19.3.1, react-dom@^19.3.1, @xyflow/react@^13.1.0, description (+30 more)

### Community 8 - "store.tsx"
Cohesion: 0.08
Nodes (33): alerts, chat, fakePlanFor(), liveLogScript, notes, otherTables, seats, table (+25 more)

### Community 9 - "Part A: What we are building"
Cohesion: 0.13
Nodes (15): A10. Usage meters and alerts, A11. Notifications, A12. Git and GitHub, A13. Sleep, lid closed, restarts, A14. Safety rules (non-negotiable), A15. How it's built, A1. The idea in one paragraph, A2. Goals for v1 (+7 more)

### Community 10 - "vitest"
Cohesion: 0.05
Nodes (39): vitest, app, bus, db, fakeCheck, folder, headers, root (+31 more)

### Community 11 - "schemas.ts"
Cohesion: 0.10
Nodes (26): ChairContext, acceptance, Checked, checkFill(), checkPlan(), checkSchema, CheckVerdict, describeIssues() (+18 more)

### Community 12 - "detect.ts"
Cohesion: 0.11
Nodes (22): CheckDef, CHECKS, COMMAND_FIXES, detectAgy(), detectClaude(), detectCodex(), detectGh(), detectGit() (+14 more)

### Community 13 - "runner.ts"
Cohesion: 0.09
Nodes (43): A5. The seats in v1, and how Roundtable reaches each one, CommandResult, installIfNeeded(), MAX_CHECK_OUTPUT, runShell(), tailOf(), ChairAnswer, ChairCallInput (+35 more)

### Community 14 - "compilerOptions"
Cohesion: 0.07
Nodes (26): compilerOptions, noEmit, outDir, rootDir, sourceMap, exclude, extends, include (+18 more)

### Community 15 - "prototype/src/App.tsx"
Cohesion: 0.13
Nodes (19): App(), MobileTab, Shell(), ChatBar(), HelpDialog(), NewTaskDialog(), reset(), submit() (+11 more)

### Community 16 - "routing/router.ts"
Cohesion: 0.09
Nodes (39): ask(), AUTO_EFFORTS, Candidate, candidates(), checkEffortFor(), choose(), CLOSENESS, closeness() (+31 more)

### Community 17 - "CheckLoop"
Cohesion: 0.24
Nodes (3): CheckLoop, say(), settle()

### Community 18 - "db/tables.ts"
Cohesion: 0.09
Nodes (21): app, db, headers, token, createTable(), findByPath(), isChair(), SeatRow (+13 more)

### Community 19 - "check.test.ts"
Cohesion: 0.09
Nodes (19): app, bus, checks, ciRuns, dataDir, db, fakeGh(), fixtures (+11 more)

### Community 20 - "manager.ts"
Cohesion: 0.08
Nodes (35): notesApi(), addNote(), addRunError(), asSeat(), deleteNote(), listNotes(), listRuns(), NoteRow (+27 more)

### Community 21 - "web/src/components/flow/buildFlow.ts"
Cohesion: 0.12
Nodes (19): PlanTask, STATE_LABELS, buildTaskFlow(), add(), handlePositions(), labelBgStyle, labelStyle, place() (+11 more)

### Community 22 - "db/tasks.ts"
Cohesion: 0.07
Nodes (36): acceptance, createBody, dependsOn, details, firstIssue(), HEARTBEAT_MS, id, NO_RUNS (+28 more)

### Community 23 - "server/index.ts"
Cohesion: 0.06
Nodes (49): setup(), createRun(), setRunSession(), setRunStats(), updateTable(), createTask(), claudeLimits(), DEMO_PARTS (+41 more)

### Community 24 - "cx"
Cohesion: 0.37
Nodes (11): TaskHeader(), DiffBar(), tabs, TaskDrawer(), Logo(), TopBar(), IconButton(), SeatBadge() (+3 more)

### Community 25 - "prototype/src/components/Middle.tsx"
Cohesion: 0.12
Nodes (24): buildPlanFlow(), buildTaskFlow(), add(), handlePositions(), place(), stateWord(), StepData, StepFields (+16 more)

### Community 26 - "tables.test.ts"
Cohesion: 0.18
Nodes (8): app, db, fakeCheck, headers, root, token, ConnectResponse, TablesResponse

### Community 27 - "useStore"
Cohesion: 0.32
Nodes (19): ActionCard(), ApprovalCard(), DoneCard(), FailedCard(), HandoffCard(), HandsOnCard(), LimitCard(), ReviewCard() (+11 more)

### Community 28 - "prototype/src/components/ui.tsx"
Cohesion: 0.16
Nodes (15): mentions, subline(), TaskCard(), TaskList(), GithubMark(), Meter(), Size, Variant (+7 more)

### Community 29 - "getTable"
Cohesion: 0.14
Nodes (22): approveBody, chatApi(), chatBody, fillBody, firstIssue(), id, createPlan(), getPlan() (+14 more)

### Community 30 - "chair.test.ts"
Cohesion: 0.10
Nodes (15): app, askGoal(), bus, chair, dataDir, db, dispatcher, fixtures (+7 more)

### Community 31 - "RunManager"
Cohesion: 0.12
Nodes (6): addRunEvent(), endRun(), setRunPid(), RunManager, SeatDriver, StartableSeat

### Community 32 - "db/limits.ts"
Cohesion: 0.14
Nodes (20): activeAlerts(), addAlert(), AlertRow, cleanLevels(), DEFAULT_ALERT_LEVELS, DEFAULT_STOP_AT, dismissAlert(), dismissOutAlerts() (+12 more)

### Community 33 - "manager.test.ts"
Cohesion: 0.10
Nodes (19): logText(), listRunEvents(), limitEvidence(), agyFixture, bus, codexFixture, dataDir, db (+11 more)

### Community 34 - "web/src/components/Middle.tsx"
Cohesion: 0.17
Nodes (22): CheckingNote(), seg(), buildPlanFlow(), depthOf(), StepFlow(), LiveLog(), Middle(), Overview() (+14 more)

### Community 35 - "devDependencies"
Cohesion: 0.10
Nodes (20): devDependencies, eslint@^10.16.0, tailwindcss@^4.3.5, tsx@^4.23.15, @types/better-sqlite3@^9.6.0, @types/node@^26.6.11, @types/react@^19.3.3, @types/react-dom@^19.3.0 (+12 more)

### Community 36 - "app.ts"
Cohesion: 0.08
Nodes (36): better-sqlite3, hono, zod, id, issuesApi(), body, notifyApi(), app (+28 more)

### Community 37 - "compilerOptions"
Cohesion: 0.12
Nodes (16): compilerOptions, isolatedModules, jsx, lib, module, moduleResolution, noEmit, noFallthroughCasesInSwitch (+8 more)

### Community 38 - "outcomes.ts"
Cohesion: 0.15
Nodes (19): routingApi(), exportOutcomes(), Joined, OUTCOME_RESULTS, outcomeCounts(), OutcomeExport, OutcomeResult, RANK (+11 more)

### Community 39 - "web/src/components/RightPanel.tsx"
Cohesion: 0.23
Nodes (14): UsageWindow, agentsText(), Alerts(), LimitRow(), Notes(), RETURN_TIMES, RightPanel(), SeatCard() (+6 more)

### Community 40 - "SeatId"
Cohesion: 0.27
Nodes (5): getTask(), server, LimitService, whenText(), SeatId

### Community 41 - "TaskInfo"
Cohesion: 0.11
Nodes (47): @tanstack/react-query, Checker, SEAT_INFO, TaskInfo, api, ActionCard(), ApprovalCard(), Card() (+39 more)

### Community 42 - "compilerOptions"
Cohesion: 0.12
Nodes (16): compilerOptions, allowImportingTsExtensions, isolatedModules, jsx, lib, module, moduleResolution, noEmit (+8 more)

### Community 43 - "dependencies"
Cohesion: 0.11
Nodes (19): dependencies, better-sqlite3@^13.2.0, @fontsource-variable/inter@^5.3.1, @fontsource-variable/jetbrains-mono@^5.3.1, hono@^5.0.0, @hono/node-server@^2.1.11, lucide-react@^1.90.0, react@^19.3.1 (+11 more)

### Community 44 - "api/tables.ts"
Cohesion: 0.15
Nodes (13): ApiDeps, cloneBody, connect(), connectBody, firstIssue(), folderPath, modelName, tablesApi() (+5 more)

### Community 45 - "models.ts"
Cohesion: 0.10
Nodes (22): CLAUDE_EFFORTS, CODEX_EFFORTS, EffortSetting, KIND_NAMES, ModelInfo, ModelSetting, nextEffort(), QUALITY_FLOOR (+14 more)

### Community 46 - "agy.ts"
Cohesion: 0.18
Nodes (19): FIXED_PROMPT, AGY_SETTINGS_FILE, agyArgs(), agyModelFlags(), agyPermissions(), agySettings(), escapeRegex(), spawnAgy() (+11 more)

### Community 47 - "chair.ts"
Cohesion: 0.12
Nodes (16): assignableSeats(), ChairOptions, enabledSeats(), Retry, ChairCall, seatPassRates(), classifyTask(), guessDifficulty() (+8 more)

### Community 48 - "code-map.yml"
Cohesion: 0.08
Nodes (23): concurrency, cancel-in-progress, group, jobs, rebuild, name, on, push (+15 more)

### Community 49 - "Welcome.tsx"
Cohesion: 0.18
Nodes (14): CHAIR_DEFAULTS, modelLabel(), ChairStep(), ConnectedTable(), ConnectStep(), handle(), submit(), FolderField() (+6 more)

### Community 50 - "package.json"
Cohesion: 0.14
Nodes (13): bugs, url, description, @tailwindcss/vite@^4.3.5, engines, node, homepage, @tailwindcss/vite (+5 more)

### Community 51 - "EventBus"
Cohesion: 0.08
Nodes (20): powerApi(), app, bus, db, fakeCheck, headers, token, EventBus (+12 more)

### Community 52 - "redactSecrets"
Cohesion: 0.07
Nodes (40): isObj(), readClaudeJson(), readCodexJson(), AGENTS_FILE, AgentsResult, agentsSection(), mergeAgents(), writeAgents() (+32 more)

### Community 53 - "components/Workflow.tsx"
Cohesion: 0.13
Nodes (18): AnyNode, FitOnCountChange(), nodeTypes, PreviewNode, PreviewNodeData, Props, TaskNode, TaskNodeData (+10 more)

### Community 54 - "usage/limits.ts"
Cohesion: 0.20
Nodes (14): DueAlert, dueAlerts(), isLimitText(), limitResetFromText(), pickMoveSeat(), seatOut(), none, NOW (+6 more)

### Community 55 - "worktrees.ts"
Cohesion: 0.13
Nodes (31): cloneRepo(), git(), gitBinary(), GitError, githubRepoFromRemote(), initRepo(), inspectFolder(), lastLines() (+23 more)

### Community 56 - "prompts.ts"
Cohesion: 0.34
Nodes (13): checkPrompt(), fillPrompt(), finish(), HOW_TO_PLAN, notesSection(), planPrompt(), projectSection(), retrySection() (+5 more)

### Community 57 - "qr.ts"
Cohesion: 0.12
Nodes (22): addEccAndInterleave(), alignmentPositions(), applyMask(), BLOCKS_M, dataCodewords(), drawCodewords(), drawFinder(), drawFormatBits() (+14 more)

### Community 58 - ".check"
Cohesion: 0.30
Nodes (8): say(), stopped(), say(), getRun(), moveTaskIf(), taskWorktree(), seen(), taskFile()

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

### Community 67 - "shared/chat.ts"
Cohesion: 0.29
Nodes (8): ChatParse, parseChat(), quickDraft(), SEAT_ALIASES, TITLE_WORDS, titleFrom(), submit(), submit()

### Community 68 - "TableInfo"
Cohesion: 0.20
Nodes (8): Chair, ChairError, noPins(), addMessage(), movePlan(), ChatMessage, PlanInfo, TableInfo

### Community 69 - "PlanReview.tsx"
Cohesion: 0.14
Nodes (15): EFFORT_LEVELS, EFFORT_NAMES, TASK_KINDS, FillTask, DIFFICULTY_NAMES, EditTask, fromEdit(), lines() (+7 more)

### Community 70 - ".feedback"
Cohesion: 0.18
Nodes (7): runsApi(), conflictFeedback(), num(), recordOutcome(), recordTaskVerdict(), Starter, isAutomaticSeat()

### Community 71 - "allowScripts"
Cohesion: 0.67
Nodes (3): allowScripts, better-sqlite3, esbuild@0.28.2

### Community 72 - "repository"
Cohesion: 0.67
Nodes (3): repository, type, url

### Community 73 - "notifier.ts"
Cohesion: 0.11
Nodes (21): DEFAULT_NTFY_SERVER, defaults(), getNotifySettings(), newTopic(), NotifyPatch, read(), saveNotifySettings(), Stored (+13 more)

### Community 74 - "claude-bridge.ts"
Cohesion: 0.16
Nodes (10): BRIDGE_SCRIPT, BridgeError, BridgeOptions, ClaudeBridge, claudeSettingsPath(), q(), State, StatusLine (+2 more)

### Community 75 - "api/usage.test.ts"
Cohesion: 0.09
Nodes (16): children, env, root, token, app, bridge, bus, db (+8 more)

### Community 76 - "task-files.ts"
Cohesion: 0.15
Nodes (19): prBody(), latestNotes(), RT_DIR, branchStart(), buildContext(), busyTasks(), fileOwners(), parsePorcelainZ() (+11 more)

### Community 77 - "Part B: Step-by-step build guide"
Cohesion: 0.11
Nodes (18): How to work through this (and save usage), Part B: Step-by-step build guide, Step 0. Your computer (once, about 15 minutes), Step 10. Usage meters, alerts, limit fallback ✅ done, Step 11. Phone notifications ✅ done, Step 12. GitHub Issues sync ✅ done, Step 13. Sleep, wake, and restarts ✅ done, Step 14. Polish and first impression ✅ done (+10 more)

### Community 78 - "WakeDetector"
Cohesion: 0.16
Nodes (3): shutdown(), WakeDetector, WakeDetectorOptions

### Community 79 - "Roundtable"
Cohesion: 0.12
Nodes (16): FAQ, For developers, Get notifications on your phone, Handy settings, How it works, Is it safe?, Quick start, Roundtable (+8 more)

### Community 81 - "UsageService"
Cohesion: 0.32
Nodes (3): rereset(), UsageService, SeatUsage

### Community 82 - "git/issues.ts"
Cohesion: 0.10
Nodes (20): Dispatcher, readyToStart(), listTables(), listTasks(), issueBody(), IssueSync, IssueSyncOptions, Json (+12 more)

### Community 83 - "api/usage.ts"
Cohesion: 0.12
Nodes (14): firstIssue(), id, levels, limitBody, moveBody, seat, settingsBody, usageApi() (+6 more)

### Community 84 - "Routing data: what Roundtable records, and how to use it"
Cohesion: 0.33
Nodes (6): Getting the data, How the router uses it, One row, Results, Routing data: what Roundtable records, and how to use it, Training your own model later

### Community 85 - "readings.ts"
Cohesion: 0.25
Nodes (17): agyUsage(), fullest(), Bucket, clampPct(), claudeStatusUsage(), one(), claudeUsage(), one() (+9 more)

### Community 86 - "starter.ts"
Cohesion: 0.16
Nodes (6): settle(), waitFor(), StartOptions, CheckHooks, LimitGate, RunInfo

### Community 87 - "check.ts"
Cohesion: 0.18
Nodes (10): say(), CheckLoopOptions, CONFLICT_FEEDBACK, MAX_CONFLICT_FIXES, POLL_MS, WAIT_FEEDBACK, waitFeedback(), CheckRequest (+2 more)

### Community 88 - "Roundtable: the plan"
Cohesion: 0.29
Nodes (3): Part C: Later, Part D: Open questions (fill in during the build), Roundtable: the plan

### Community 89 - "service.ts"
Cohesion: 0.23
Nodes (8): runsToday(), codexSessionsDir(), findCodexRollout(), readCodexTokenLines(), subdirs(), STOP_AT, UsageOptions, SEAT_IDS

### Community 90 - "Checklist.tsx"
Cohesion: 0.21
Nodes (11): CHECK_IDS, CheckId, CheckItem, CheckStatus, Checklist(), CheckRow(), ChecksState, CopyButton() (+3 more)

## Knowledge Gaps
- **8 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `TaskInfo` connect `TaskInfo` to `checks.ts`, `shared/types.ts`, `github.ts`, `TablePage.tsx`, `web/src/components/ui.tsx`, `web/src/components/TaskDrawer.tsx`, `schemas.ts`, `CheckLoop`, `db/tables.ts`, `check.test.ts`, `manager.ts`, `web/src/components/flow/buildFlow.ts`, `db/tasks.ts`, `chair.test.ts`, `RunManager`, `manager.test.ts`, `web/src/components/Middle.tsx`, `web/src/components/RightPanel.tsx`, `chair.ts`, `EventBus`, `components/Workflow.tsx`, `worktrees.ts`, `prompts.ts`, `.check`, `TableInfo`, `PlanReview.tsx`, `.feedback`, `notifier.ts`, `api/usage.test.ts`, `task-files.ts`, `git/issues.ts`, `api/usage.ts`, `starter.ts`, `check.ts`?**
  _High betweenness centrality (0.048) - this node is a cross-community bridge._
- **Should `shared/types.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.07308970099667775 - nodes in this community are weakly interconnected._
- **Why does `SeatId` connect `SeatId` to `shared/types.ts`, `web/src/components/ChatBar.tsx`, `web/src/components/ui.tsx`, `schemas.ts`, `routing/router.ts`, `db/tables.ts`, `manager.ts`, `db/tasks.ts`, `server/index.ts`, `getTable`, `RunManager`, `db/limits.ts`, `outcomes.ts`, `web/src/components/RightPanel.tsx`, `TaskInfo`, `models.ts`, `chair.ts`, `usage/limits.ts`, `prompts.ts`, `shared/chat.ts`, `TableInfo`, `PlanReview.tsx`, `task-files.ts`, `UsageService`, `git/issues.ts`, `api/usage.ts`, `starter.ts`, `service.ts`?**
  _High betweenness centrality (0.041) - this node is a cross-community bridge._
- **Should `github.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.11724137931034483 - nodes in this community are weakly interconnected._
- **Why does `vitest` connect `vitest` to `github.ts`, `schemas.ts`, `detect.ts`, `runner.ts`, `routing/router.ts`, `db/tables.ts`, `check.test.ts`, `server/index.ts`, `tables.test.ts`, `chair.test.ts`, `manager.test.ts`, `devDependencies`, `app.ts`, `TaskInfo`, `agy.ts`, `chair.ts`, `package.json`, `EventBus`, `redactSecrets`, `components/Workflow.tsx`, `usage/limits.ts`, `worktrees.ts`, `qr.ts`, `resume.ts`, `shared/chat.ts`, `api/usage.test.ts`, `task-files.ts`, `WakeDetector`, `git/issues.ts`, `readings.ts`?**
  _High betweenness centrality (0.035) - this node is a cross-community bridge._
- **Should `TablePage.tsx` be split into smaller, more focused modules?**
  _Cohesion score 0.09574468085106383 - nodes in this community are weakly interconnected._
- **Should `web/src/components/ui.tsx` be split into smaller, more focused modules?**
  _Cohesion score 0.11596638655462185 - nodes in this community are weakly interconnected._