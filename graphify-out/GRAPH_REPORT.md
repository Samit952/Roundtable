# Graph Report - Roundtable  (2026-12-12)

## Corpus Check
- 160 files · ~119,566 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 7 file(s) not represented in the graph (top: (none) 3, .jsonl 3, .zip 1)

## Summary
- 1584 nodes · 4600 edges · 73 communities (64 shown, 9 thin omitted)
- Extraction: 98% EXTRACTED · 2% INFERRED · 0% AMBIGUOUS · INFERRED: 102 edges (avg confidence: 0.85)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `4c248195`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- redactSecrets
- shared/types.ts
- github.ts
- TablePage.tsx
- web/src/components/ChatBar.tsx
- web/src/components/ui.tsx
- web/src/components/ActionCard.tsx
- prototype/package.json
- store.tsx
- Part B: Step-by-step build guide
- getTask
- schemas.ts
- detect.ts
- starter.ts
- compilerOptions
- prototype/src/App.tsx
- which.ts
- TaskInfo
- notes.test.ts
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
- api/chat.ts
- chair.test.ts
- .execute
- check.ts
- manager.test.ts
- web/src/components/TaskDrawer.tsx
- devDependencies
- web/src/components/Middle.tsx
- compilerOptions
- readings.ts
- web/src/components/RightPanel.tsx
- checks.ts
- cx
- compilerOptions
- dependencies
- db/tables.ts
- notes.ts
- manager.ts
- SeatId
- code-map.yml
- Welcome.tsx
- package.json
- api/runs.ts
- RunEventData
- components/Workflow.tsx
- context.test.ts
- settle
- web/vite.config.ts
- app.ts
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
1. `redactSecrets()` - 45 edges
2. `TaskInfo` - 44 edges
3. `cx()` - 41 edges
4. `RunEventData` - 37 edges
5. `TableInfo` - 36 edges
6. `useStore()` - 34 edges
7. `cx()` - 33 edges
8. `clip()` - 33 edges
9. `RunManager` - 32 edges
10. `CheckLoop` - 31 edges

## Surprising Connections (you probably didn't know these)
- `A8. The Chair: planning and the check loop` --references--> `assignableSeats()`  [INFERRED]
  PLAN.md → server/chair/chair.ts
- `The seam (where the real backend plugs in)` --references--> `useStore()`  [INFERRED]
  prototype/README.md → prototype/src/state/store.tsx
- `The seam (where the real backend plugs in)` --references--> `useDerived()`  [INFERRED]
  prototype/README.md → prototype/src/state/store.tsx
- `The seam (where the real backend plugs in)` --references--> `State`  [INFERRED]
  prototype/README.md → prototype/src/state/store.tsx
- `notesSection()` --calls--> `seatLabel()`  [EXTRACTED]
  server/chair/prompts.ts → shared/types.ts

## Import Cycles
- None detected.

## Communities (73 total, 9 thin omitted)

### Community 0 - "redactSecrets"
Cohesion: 0.11
Nodes (20): Json, shortPath(), ClaudeResult, ClaudeStreamParser, extractForTheTeam(), isObj(), Json, LineSplitter (+12 more)

### Community 1 - "shared/types.ts"
Cohesion: 0.09
Nodes (33): cloneBody, connectBody, folderPath, updateBody, ApiError, ApprovePlanRequest, CHAIR_SEATS, ChatRequest (+25 more)

### Community 2 - "github.ts"
Cohesion: 0.08
Nodes (51): say(), baseRef(), bodyFile(), branchDiff(), CiState, ciState(), commitsAheadOf(), DIFF_PER_FILE (+43 more)

### Community 3 - "TablePage.tsx"
Cohesion: 0.12
Nodes (30): api, App(), Session, useChat(), Message(), Mark(), readTheme(), Shell() (+22 more)

### Community 4 - "web/src/components/ChatBar.tsx"
Cohesion: 0.09
Nodes (35): @tanstack/react-query, parseChat(), Checker, PLAN_MODELS, PlanModel, refresh(), useApprovePlan(), useCancelPlan() (+27 more)

### Community 5 - "web/src/components/ui.tsx"
Cohesion: 0.14
Nodes (21): TaskState, FillBar(), Props, subline(), TaskCard(), SeatBadge(), SeatDot(), Size (+13 more)

### Community 6 - "web/src/components/ActionCard.tsx"
Cohesion: 0.33
Nodes (18): ActionCard(), ApprovalCard(), Card(), DoneCard(), FailedCard(), LimitCard(), ReviewCard(), StartControls() (+10 more)

### Community 7 - "prototype/package.json"
Cohesion: 0.07
Nodes (38): dependencies, @fontsource-variable/inter@^5.3.1, @fontsource-variable/jetbrains-mono@^5.3.1, lucide-react@^1.90.0, react@^19.3.1, react-dom@^19.3.1, @xyflow/react@^13.1.0, description (+30 more)

### Community 8 - "store.tsx"
Cohesion: 0.08
Nodes (34): The seam (where the real backend plugs in), alerts, chat, fakePlanFor(), liveLogScript, notes, otherTables, seats (+26 more)

### Community 9 - "Part B: Step-by-step build guide"
Cohesion: 0.05
Nodes (36): A10. Usage meters and alerts, A11. Notifications, A12. Git and GitHub, A13. Sleep, lid closed, restarts, A14. Safety rules (non-negotiable), A15. How it's built, A1. The idea in one paragraph, A2. Goals for v1 (+28 more)

### Community 10 - "getTask"
Cohesion: 0.30
Nodes (8): say(), stopped(), say(), addRunEvent(), getRun(), moveTaskIf(), taskWorktree(), getTask()

### Community 11 - "schemas.ts"
Cohesion: 0.05
Nodes (53): A8. The Chair: planning and the check loop, chatApi(), assignableSeats(), Chair, ChairError, enabledSeats(), acceptance, checkFill() (+45 more)

### Community 12 - "detect.ts"
Cohesion: 0.12
Nodes (21): CheckDef, CHECKS, COMMAND_FIXES, detectAgy(), detectClaude(), detectCodex(), detectGh(), detectGit() (+13 more)

### Community 13 - "starter.ts"
Cohesion: 0.22
Nodes (6): createRun(), checkStart(), RunError, CheckHooks, makeStarter(), RunInfo

### Community 14 - "compilerOptions"
Cohesion: 0.07
Nodes (26): compilerOptions, noEmit, outDir, rootDir, sourceMap, exclude, extends, include (+18 more)

### Community 15 - "prototype/src/App.tsx"
Cohesion: 0.16
Nodes (17): App(), MobileTab, Shell(), HelpDialog(), NewTaskDialog(), reset(), submit(), Row() (+9 more)

### Community 16 - "which.ts"
Cohesion: 0.15
Nodes (25): CommandResult, installIfNeeded(), MAX_CHECK_OUTPUT, runShell(), tailOf(), realGh(), systemProbe(), buildCmdLine() (+17 more)

### Community 17 - "TaskInfo"
Cohesion: 0.17
Nodes (5): runsApi(), CheckLoop, shutdown(), Starter, TaskInfo

### Community 18 - "notes.test.ts"
Cohesion: 0.06
Nodes (32): children, env, root, token, app, bus, db, fakeCheck (+24 more)

### Community 19 - "check.test.ts"
Cohesion: 0.09
Nodes (18): app, bus, checks, ciRuns, dataDir, db, fakeGh(), fixtures (+10 more)

### Community 20 - "db/runs.ts"
Cohesion: 0.15
Nodes (16): addRunError(), asSeat(), AUTOMATIC_SEATS_SQL, listRuns(), NoteRow, parseFiles(), runBaseSha(), runningRuns() (+8 more)

### Community 21 - "web/src/components/flow/buildFlow.ts"
Cohesion: 0.14
Nodes (18): PlanTask, STATE_LABELS, add(), handlePositions(), labelBgStyle, labelStyle, place(), StepData (+10 more)

### Community 22 - "api/tasks.ts"
Cohesion: 0.06
Nodes (39): acceptance, createBody, dependsOn, details, firstIssue(), HEARTBEAT_MS, id, NO_RUNS (+31 more)

### Community 23 - "server/index.ts"
Cohesion: 0.12
Nodes (17): app, bus, chair, checks, db, dbFile, dispatcher, interrupted (+9 more)

### Community 24 - "prototype/src/components/Middle.tsx"
Cohesion: 0.22
Nodes (18): ChatBar(), Workflow(), DrawerTab, kindColor, LiveLog(), Middle(), PlanHeader(), TaskHeader() (+10 more)

### Community 25 - "ref_react"
Cohesion: 0.14
Nodes (18): buildPlanFlow(), buildTaskFlow(), add(), handlePositions(), place(), stateWord(), StepData, StepFields (+10 more)

### Community 26 - "ref_node_path"
Cohesion: 0.15
Nodes (14): vitest, openDb(), loadMigrations(), migrate(), Migration, A15_TABLES, dataDir(), migrationsDir (+6 more)

### Community 27 - "useStore"
Cohesion: 0.32
Nodes (19): ActionCard(), ApprovalCard(), DoneCard(), FailedCard(), HandoffCard(), HandsOnCard(), LimitCard(), ReviewCard() (+11 more)

### Community 28 - "prototype/src/components/ui.tsx"
Cohesion: 0.16
Nodes (16): mentions, subline(), TaskCard(), TaskList(), GithubMark(), Size, Variant, variants (+8 more)

### Community 29 - "api/chat.ts"
Cohesion: 0.18
Nodes (10): zod@^4.6.7, zod, approveBody, chatBody, fillBody, firstIssue(), id, ApprovePlanResponse (+2 more)

### Community 30 - "chair.test.ts"
Cohesion: 0.10
Nodes (15): app, askGoal(), bus, chair, dataDir, db, dispatcher, fixtures (+7 more)

### Community 31 - ".execute"
Cohesion: 0.16
Nodes (7): endRun(), setRunPid(), setRunSession(), fallbackNote(), RunManager, SeatDriver, StartableSeat

### Community 32 - "check.ts"
Cohesion: 0.09
Nodes (34): ChairOptions, CheckLoopOptions, POLL_MS, prBody(), CHAIR_PROMPT, ChairContext, checkPrompt(), CheckRequest (+26 more)

### Community 33 - "manager.test.ts"
Cohesion: 0.10
Nodes (18): logText(), newTask(), listRunEvents(), createTask(), agyFixture, bus, codexFixture, dataDir (+10 more)

### Community 34 - "web/src/components/TaskDrawer.tsx"
Cohesion: 0.15
Nodes (23): SEAT_INFO, seatLabel(), TableInfo, formatTime(), queuedText(), StateChip(), CHECKER_NAMES, CheckHistory() (+15 more)

### Community 35 - "devDependencies"
Cohesion: 0.10
Nodes (20): devDependencies, eslint@^10.16.0, tailwindcss@^4.3.5, @tailwindcss/vite@^4.3.5, tsx@^4.23.15, @types/better-sqlite3@^9.6.0, @types/node@^26.6.11, @types/react-dom@^19.3.0 (+12 more)

### Community 36 - "web/src/components/Middle.tsx"
Cohesion: 0.18
Nodes (15): CheckingNote(), roundText(), ChatBar(), buildPlanFlow(), depthOf(), buildTaskFlow(), StepFlow(), Middle() (+7 more)

### Community 37 - "compilerOptions"
Cohesion: 0.12
Nodes (16): compilerOptions, isolatedModules, jsx, lib, module, moduleResolution, noEmit, noFallthroughCasesInSwitch (+8 more)

### Community 38 - "readings.ts"
Cohesion: 0.22
Nodes (16): agyUsage(), fullest(), Bucket, clampPct(), claudeUsage(), one(), collect(), highestUse() (+8 more)

### Community 39 - "web/src/components/RightPanel.tsx"
Cohesion: 0.28
Nodes (10): agentsText(), Notes(), RightPanel(), SeatCard(), Seats(), UsageMeters(), when(), windowSub() (+2 more)

### Community 40 - "checks.ts"
Cohesion: 0.23
Nodes (9): CheckRow, createCheck(), getCheck(), listChecks(), parseList(), pendingFeedback(), setVerdict(), toCheck() (+1 more)

### Community 41 - "cx"
Cohesion: 0.27
Nodes (13): RunEvent, LiveLog(), countLines(), Line(), Row(), RunLog(), seconds(), useRunLog() (+5 more)

### Community 42 - "compilerOptions"
Cohesion: 0.12
Nodes (16): compilerOptions, allowImportingTsExtensions, isolatedModules, jsx, lib, module, moduleResolution, noEmit (+8 more)

### Community 43 - "dependencies"
Cohesion: 0.11
Nodes (18): dependencies, better-sqlite3@^13.2.0, @fontsource-variable/inter@^5.3.1, @fontsource-variable/jetbrains-mono@^5.3.1, hono@^5.0.0, @hono/node-server@^2.1.11, lucide-react@^1.90.0, react@^19.3.1 (+10 more)

### Community 44 - "db/tables.ts"
Cohesion: 0.13
Nodes (18): ApiDeps, connect(), firstIssue(), tablesApi(), seatProblem(), Dispatcher, readyToStart(), createTable() (+10 more)

### Community 45 - "notes.ts"
Cohesion: 0.17
Nodes (16): id, MAX_NOTE, noteBody, notesApi(), addNote(), deleteNote(), listNotes(), toNote() (+8 more)

### Community 46 - "manager.ts"
Cohesion: 0.11
Nodes (28): branchName(), slugify(), Active, AfterRun, StartOptions, BusyTask, contextMarkdown(), FIXED_PROMPT (+20 more)

### Community 47 - "SeatId"
Cohesion: 0.16
Nodes (12): ChatParse, quickDraft(), SEAT_ALIASES, TITLE_WORDS, titleFrom(), SeatConfig, SeatId, Props (+4 more)

### Community 48 - "code-map.yml"
Cohesion: 0.08
Nodes (23): concurrency, cancel-in-progress, group, jobs, rebuild, name, on, push (+15 more)

### Community 49 - "Welcome.tsx"
Cohesion: 0.10
Nodes (24): ChairSeat, CheckId, CheckStatus, ApiError, request(), Checklist(), CheckRow(), ChecksState (+16 more)

### Community 50 - "package.json"
Cohesion: 0.14
Nodes (13): bugs, url, description, @types/react@^19.3.3, engines, node, homepage, @types/react (+5 more)

### Community 51 - "api/runs.ts"
Cohesion: 0.22
Nodes (8): after, feedbackBody, id, startBody, RunEventsResponse, StartTaskResponse, TaskChecksResponse, TaskRunsResponse

### Community 52 - "RunEventData"
Cohesion: 0.19
Nodes (9): SeatParser, AgyStreamParser, isObj(), num(), parseAll(), SeatResult, CodexStreamParser, isObj() (+1 more)

### Community 53 - "components/Workflow.tsx"
Cohesion: 0.13
Nodes (17): AnyNode, FitOnCountChange(), nodeTypes, PreviewNode, PreviewNodeData, Props, TaskNode, TaskNodeData (+9 more)

### Community 54 - "context.test.ts"
Cohesion: 0.22
Nodes (12): latestNotes(), setRunWorktree(), setTaskWorktree(), listTasks(), branchStart(), buildContext(), busyTasks(), parsePorcelainZ() (+4 more)

### Community 55 - "settle"
Cohesion: 0.29
Nodes (3): settle(), waitFor(), settle()

### Community 58 - "app.ts"
Cohesion: 0.14
Nodes (17): better-sqlite3, hono, usageApi(), AppOptions, createApp(), runsToday(), detectAll(), detectOne() (+9 more)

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

- **Why does `TaskInfo` connect `TaskInfo` to `shared/types.ts`, `github.ts`, `TablePage.tsx`, `web/src/components/ChatBar.tsx`, `web/src/components/ui.tsx`, `web/src/components/ActionCard.tsx`, `getTask`, `schemas.ts`, `starter.ts`, `check.test.ts`, `web/src/components/flow/buildFlow.ts`, `api/tasks.ts`, `chair.test.ts`, `check.ts`, `manager.test.ts`, `web/src/components/TaskDrawer.tsx`, `web/src/components/Middle.tsx`, `web/src/components/RightPanel.tsx`, `db/tables.ts`, `manager.ts`, `SeatId`, `api/runs.ts`, `components/Workflow.tsx`?**
  _High betweenness centrality (0.062) - this node is a cross-community bridge._
- **Should `redactSecrets` be split into smaller, more focused modules?**
  _Cohesion score 0.10801393728222997 - nodes in this community are weakly interconnected._
- **Why does `assignableSeats()` connect `schemas.ts` to `check.ts`?**
  _High betweenness centrality (0.039) - this node is a cross-community bridge._
- **Should `shared/types.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.08571428571428572 - nodes in this community are weakly interconnected._
- **Why does `A8. The Chair: planning and the check loop` connect `schemas.ts` to `Part B: Step-by-step build guide`?**
  _High betweenness centrality (0.039) - this node is a cross-community bridge._
- **Should `github.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.07518796992481203 - nodes in this community are weakly interconnected._
- **Should `TablePage.tsx` be split into smaller, more focused modules?**
  _Cohesion score 0.12091038406827881 - nodes in this community are weakly interconnected._