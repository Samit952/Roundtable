// Types shared by the server and the web app.
import type { Difficulty, Effort, RoutingMode, SeatModels, TaskKind } from "./models.js";

export const SEAT_IDS = ["claude", "agy", "codex"] as const;
export type SeatId = (typeof SEAT_IDS)[number];

/**
 * Seats Roundtable had before every seat became automatic. Old runs and notes
 * can still name them, so the page can show their names; nothing new uses them.
 */
export const RETIRED_SEAT_IDS = ["agy-app", "gemini-app", "chatgpt"] as const;
export type RetiredSeatId = (typeof RETIRED_SEAT_IDS)[number];
/** A seat named by a saved record (a run, a note): today's seats or a retired one. */
export type AnySeatId = SeatId | RetiredSeatId;

/**
 * Seats that can be the Chair (A4, A8): their CLI reads the whole request on stdin
 * and answers once with no tools. Both are recommended; the Antigravity CLI can't
 * take a request on stdin in headless mode, so it can't be the Chair.
 */
export const CHAIR_SEATS = ["claude", "codex"] as const satisfies readonly SeatId[];
export type ChairSeat = (typeof CHAIR_SEATS)[number];

/** Static facts about each seat (A5). Every seat is automatic: Roundtable starts its official CLI. */
export const SEAT_INFO: Record<SeatId, { name: string; defaultRole: string; enabledByDefault: boolean; strengths: string }> = {
  claude: {
    name: "Claude Code",
    defaultRole: "Website and app code",
    enabledByDefault: true,
    strengths: "Anthropic's Claude models: multi-file changes, refactors, UI work, following project rules closely",
  },
  agy: {
    name: "Antigravity CLI",
    defaultRole: "Videos, media scripts, research, ideas and captions",
    enabledByDefault: true,
    strengths: "Gemini models: research and writing, captions and scripts, media and video code, large files and long context",
  },
  codex: {
    name: "Codex CLI",
    defaultRole: "Second coder: fixes, tests, small features",
    enabledByDefault: true,
    strengths: "OpenAI models (signs in with a ChatGPT plan): well-scoped coding, tests, scripts and small fixes",
  },
};

const RETIRED_NAMES: Record<RetiredSeatId, string> = { "agy-app": "Antigravity app", "gemini-app": "Gemini app", chatgpt: "ChatGPT" };

export function isSeatId(v: unknown): v is SeatId {
  return typeof v === "string" && (SEAT_IDS as readonly string[]).includes(v);
}

/** A seat's name for display, also for a retired seat an old record names. */
export function seatLabel(seat: string | null | undefined): string {
  if (!seat) return "No seat";
  if (isSeatId(seat)) return SEAT_INFO[seat].name;
  return RETIRED_NAMES[seat as RetiredSeatId] ?? seat;
}

export const TASK_STATES = [
  "todo",
  "working",
  "checking",
  "needs_you",
  "review",
  "waiting_for_limit",
  "done",
  "failed",
] as const;
export type TaskState = (typeof TASK_STATES)[number];

/** Plain-words names for the states (A6, A7). */
export const STATE_LABELS: Record<TaskState, string> = {
  todo: "To do",
  working: "Working",
  checking: "Checking",
  needs_you: "Needs you",
  review: "Review",
  waiting_for_limit: "Waiting for limit",
  done: "Done",
  failed: "Failed",
};

/** The order of the task list's groups (A6). Failed sits with the states that need a look. */
export const STATE_ORDER: readonly TaskState[] = [
  "working",
  "checking",
  "needs_you",
  "failed",
  "review",
  "waiting_for_limit",
  "todo",
  "done",
];

/** The moves a task may make, from the A7 diagram. Roundtable alone makes Review → Needs you (the check command fails with the latest base) and holds a later round in Waiting for limit. */
export const TASK_TRANSITIONS: Record<TaskState, readonly TaskState[]> = {
  todo: ["working", "waiting_for_limit"],
  waiting_for_limit: ["todo"],
  working: ["checking", "failed"],
  checking: ["working", "needs_you", "review"],
  needs_you: ["working", "review", "done"],
  review: ["done", "working"],
  failed: ["todo", "done"],
  done: [],
};

/**
 * The moves you make by hand. The runner alone puts a task to work (Start), and only a pass or
 * Approve brings it to Review, because they push the branch and open the pull request. Waiting
 * for limit is where a start goes when the AI is out of usage.
 */
export function handMoves(from: TaskState): TaskState[] {
  return TASK_TRANSITIONS[from].filter((s) => s !== "working" && s !== "review" && s !== "waiting_for_limit");
}

export function canMove(from: TaskState, to: TaskState): boolean {
  return TASK_TRANSITIONS[from].includes(to);
}

export type HealthResponse = {
  ok: true;
  name: "roundtable";
  version: string;
  /** Running with `--demo`: made-up data, fake seats (Step 14). */
  demo: boolean;
};

export type ApiError = {
  error: string;
};

// ---- Setup checklist (Step 2) ----

/** What a seat's detect() reports (A15 Seat interface). */
export type DetectResult = {
  installed: boolean;
  signedIn: boolean | "unknown";
  version?: string;
  /** One line telling the user how to fix what's missing. */
  fix?: string;
  /** `fix` is a command to paste into a terminal. */
  fixIsCommand?: boolean;
  /** Installed and signed in, but something still has to be set: what to do, in one line. */
  setup?: string;
};

export const CHECK_IDS = ["git", "gh", "claude", "agy", "codex"] as const;
export type CheckId = (typeof CHECK_IDS)[number];

export type CheckStatus = "ok" | "missing" | "signed-out" | "setup" | "unknown";

export type CheckItem = {
  id: CheckId;
  label: string;
  optional: boolean;
  status: CheckStatus;
  version?: string;
  /** Short plain-words explanation of the status. */
  detail: string;
  /** One-line fix, often a command to run. */
  fix?: string;
  /** True when `fix` is a command to paste into a terminal (the page offers Copy). */
  fixIsCommand?: boolean;
};

export type ChecksResponse = { checks: CheckItem[] };

// ---- Tables and seats ----

export type SeatConfig = {
  seat: SeatId;
  role: string;
  enabled: boolean;
  /** "auto" = Roundtable picks per task, "default" = the CLI's own default, else a model name. */
  model: string;
  /** "auto", "default", or an effort level. */
  effort: string;
};

/** What PATCH /tables takes for a seat: model and effort may be left out. */
export type SeatConfigPatch = { seat: SeatId; role: string; enabled: boolean; model?: string; effort?: string };

export type TableInfo = {
  id: number;
  name: string;
  path: string;
  githubRepo: string | null;
  baseBranch: string;
  chairSeat: ChairSeat;
  /** Check-loop rounds before a task goes to Needs you (A8). */
  maxRounds: number;
  /** The model the Chair plans with (A8: the cheapest good one, default Haiku, or GPT-6.1 Terra for Codex). */
  planModel: string;
  /** The model the Chair checks with (A8: stronger than planning, default Sonnet, or GPT-6.2 Sol for Codex). */
  checkModel: string;
  /** The Chair's effort when planning. Null = the CLI's default. */
  planEffort: Effort | null;
  /** The Chair's effort when checking. Null = the CLI's default, one level up for a hard task. */
  checkEffort: Effort | null;
  /** How the router trades usage against quality when it picks seats, models and effort. */
  routingMode: RoutingMode;
  /** The project's own test command, run in the worktree after every run (A8). Null = none. */
  checkCommand: string | null;
  /** Install the project's packages before the check command when they are missing or changed (A12). */
  installFirst: boolean;
  /** Claude Code loads the project's own settings too: hooks, MCP servers, permissions (opt-in, A14 rule 5). */
  claudeProject: boolean;
  /** Who checks finished runs by default: the Chair, or the user (A8). */
  checker: Checker;
  /** Merge the PR by itself once the check passed and GitHub's checks are green (opt-in, A12). */
  autoMerge: boolean;
  /** What happens to a task whose seat is out of usage (A10): ask, move it, or wait. */
  limitFallback: LimitRule;
  /** Open, close and import GitHub issues (A12). Only does anything when the table has a GitHub remote. */
  issuesSync: boolean;
  /** The last Issues sync problem, shown as a small warning. Null = working (or off). */
  issuesError: string | null;
  /** Labeled issues that didn't become tasks, because somebody outside the project wrote them. */
  issuesSkipped?: number;
  /** Why the pull requests can't be read on GitHub right now. Null = they can, or nobody looked yet. */
  githubError?: string | null;
  /** The project's folder isn't there anymore: moved, renamed or deleted. */
  folderGone?: boolean;
  createdAt: string;
  seats: SeatConfig[];
};

export type TablesResponse = { tables: TableInfo[] };

export type ConnectRequest = { path: string };
export type CloneRequest = { url: string; parentDir: string };
export type UpdateTableRequest = {
  /** The branch tasks start from and pull requests go into. It has to exist. */
  baseBranch?: string;
  chairSeat?: ChairSeat;
  seats?: SeatConfigPatch[];
  /** A model of the Chair's seat. Changing the Chair resets both models to its defaults unless given. */
  planModel?: string;
  checkModel?: string;
  /** null = the CLI's default. */
  planEffort?: Effort | null;
  checkEffort?: Effort | null;
  routingMode?: RoutingMode;
  /** "" or null clears it. */
  checkCommand?: string | null;
  installFirst?: boolean;
  claudeProject?: boolean;
  checker?: Checker;
  maxRounds?: number;
  autoMerge?: boolean;
  limitFallback?: LimitRule;
  issuesSync?: boolean;
};

/** GET /tables/:id/suggested-check: the project's own test script as a command, or null when it has none. */
export type SuggestedCheckResponse = { command: string | null };

/**
 * POST /tables answers either with the table or with "this folder needs git init first"
 * (`isRepo`: it is a repo, but has no commit a task could start from).
 * `leftOut`: what the first commit doesn't hold.
 */
export type ConnectResponse = { table: TableInfo; leftOut?: string[] } | { needsInit: true; path: string; isRepo?: boolean };

export type PickFolderResponse = { path: string | null };

// ---- Tasks (Step 3) ----

/** One thing the look before a push found. `line` is null when the whole file is meant. "conflict": conflict markers are still in it. "missing": files that would not be in the pull request. */
export type PushHoldItem = { kind: "secret" | "conflict" | "missing"; file: string; line: number | null; what: string };

/** Why a finished branch wasn't pushed. `key` stands for exactly these items. */
export type PushHold = { key: string; items: PushHoldItem[] };

/** What a stopped push is mostly about: a secret goes before the rest. */
export function holdKind(items: readonly Pick<PushHoldItem, "kind">[]): PushHoldItem["kind"] {
  return (["secret", "conflict"] as const).find((k) => items.some((i) => i.kind === k)) ?? "missing";
}

/** How finished work left Roundtable: a pull request, a pushed branch without one, a branch only in your project, or no changed files. */
export type TaskResult = "pr" | "pushed" | "local" | "nothing";

/**
 * What GitHub last said about a task's pull request. "blocked": something on GitHub keeps it from
 * merging, like a required review or its draft state. Null = not asked yet.
 */
export const PR_STATES = ["open", "checks_running", "checks_failed", "blocked", "conflicts", "closed", "merged"] as const;
export type PrState = (typeof PR_STATES)[number];

export type TaskInfo = {
  id: number;
  tableId: number;
  title: string;
  details: string;
  /** null = none yet: the Chair picks it for a one-line task (chairFills), else you do at Start. */
  seat: SeatId | null;
  whyThisSeat: string | null;
  /** What kind of work it is and how hard, for routing. Null = not known yet (guessed at start). */
  kind: TaskKind | null;
  difficulty: Difficulty | null;
  /** A model you pinned for this task. Null = the seat's setting (usually picked per task). */
  model: string | null;
  /** An effort you pinned for this task. Null = the seat's setting. */
  effort: Effort | null;
  state: TaskState;
  acceptance: string[];
  /** Ids of tasks that must finish first ("this task waits for those"). */
  dependsOn: number[];
  round: number;
  branch: string | null;
  prUrl: string | null;
  /** The branch this task's branch was made from, where its pull request goes. Null until it has one: then it's the table's base branch. */
  baseBranch?: string | null;
  prState: PrState | null;
  /** The branch its pull request goes into, or was merged into, when that isn't the task's base branch. */
  prBase?: string | null;
  /** Null until the task is in Review or Done. */
  result: TaskResult | null;
  /** Set while a push waits for your word, because of what the look before it found. */
  pushHold: PushHold | null;
  /** Git refused to commit the last run's work, so it is only in the task's folder. */
  uncommitted?: boolean;
  /** The task's GitHub issue (A12 Issues sync), when it has one. */
  issueUrl: string | null;
  /** Made from an issue somebody opened on GitHub. */
  fromIssue: boolean;
  /** A one-line task: the Chair fills in the title, details, seat and done-when later. */
  chairFills: boolean;
  /** Starts by itself once what it waits for is Done and its seat is free (approved plans, "@seat ..."). */
  queued: boolean;
  /** The Chair's plan this task came from. */
  planId: number | null;
  /** Who checks this task's runs. Null = the table's setting. */
  checker: Checker | null;
  /** This task's own answer to "its seat is out of usage" (the limit card's Wait). Null = the table's rule. */
  limitFallback: LimitRule | null;
  /** The task's latest run, if it has had one. */
  runId: number | null;
  /** True while a seat process is working on it (Stop is possible). */
  running: boolean;
  /** What you pressed on its card that is still going. */
  pressed?: "approve" | "commit";
  createdAt: string;
  updatedAt: string;
};

export type TasksResponse = { tasks: TaskInfo[] };

export type CreateTaskRequest = {
  tableId: number;
  title: string;
  details?: string;
  seat: SeatId | null;
  acceptance?: string[];
  dependsOn?: number[];
  chairFills?: boolean;
  /** Start a run right away (quick tasks made with @claude). */
  start?: boolean;
};

/** The task; startError says why a requested start didn't happen. */
export type CreateTaskResponse = TaskInfo & { startError?: string };

export type UpdateTaskRequest = {
  title?: string;
  details?: string;
  seat?: SeatId | null;
  acceptance?: string[];
  dependsOn?: number[];
  /** A move; must be allowed by TASK_TRANSITIONS. */
  state?: TaskState;
  chairFills?: boolean;
  /** null = use the table's setting. */
  checker?: Checker | null;
  kind?: TaskKind | null;
  difficulty?: Difficulty | null;
  /** null = not pinned. */
  model?: string | null;
  effort?: Effort | null;
};

// ---- Live updates (GET /api/events, Server-Sent Events) ----

/** Something changed; the page refetches what the event names. */
export type ServerEvent =
  | { type: "tasks"; tableId: number }
  | { type: "table"; tableId: number }
  /** A run has new log events: fetch them with GET /runs/:id/events?after=. */
  | { type: "run"; tableId: number; taskId: number; runId: number }
  /** A shared note was added. */
  | { type: "notes"; tableId: number }
  /** The chat thread or a plan changed. */
  | { type: "chat"; tableId: number }
  /** New usage numbers (a run reported them, or agy usage was read), or a seat ran out or came back. */
  | { type: "usage" }
  /** A usage alert fired or was dismissed. */
  | { type: "alerts" }
  /** A task stays where it is but now waits for you (a phone push says why). */
  | { type: "waits"; tableId: number; taskId: number; text: string };

// ---- Runs (Step 4) ----

/** Seats Roundtable drives by itself (A5): a program it starts and reads. Since Step 10, every seat. */
export const STARTABLE_SEATS = SEAT_IDS;
export type StartableSeat = SeatId;

/** True for a seat Roundtable can start (any current seat; not a retired one or none). */
export function isAutomaticSeat(seat: string | null): seat is SeatId {
  return isSeatId(seat);
}

/**
 * Task states a run can start from: every state with a Working arrow in A7,
 * plus Failed (which goes back through To do). Starting again reuses the worktree.
 */
export const STARTABLE_STATES = ["todo", "failed", "checking", "needs_you", "review"] as const satisfies readonly TaskState[];

/** Who checks a finished run (A8). */
export const CHECKERS = ["chair", "me"] as const;
export type Checker = (typeof CHECKERS)[number];

/** One round's check (A8): the check command's result plus the Checker's verdict, or the user's own feedback. */
export type CheckInfo = {
  id: number;
  taskId: number;
  runId: number | null;
  round: number;
  /** "check": the check loop. "user": feedback the user sent from the drawer. */
  source: "check" | "user";
  command: string | null;
  /** null = no check command ran. */
  commandPassed: boolean | null;
  /** The command's output, trimmed to its end. */
  commandOutput: string | null;
  checker: Checker;
  /** null = no verdict yet (waiting for the user, or the Chair couldn't answer). */
  pass: boolean | null;
  problems: string[];
  feedback: string | null;
  /** Why no verdict came: the Chair failed, or the check command couldn't say anything about the work (then `commandPassed` is false). */
  error: string | null;
  /** The commit it was made on. Auto-merge merges no other. Null = not known (an older check, your feedback). */
  commitSha: string | null;
  /** Files whose changes were too long for the Chair to see in full. */
  unseen: string[];
  kind: CheckKind;
  /** A run was given its feedback. */
  sent: boolean;
  createdAt: string;
};

/** What a check's row holds: your feedback, the Chair's verdict, a conflict to fix, files it waits for, or a folder with its own .git. */
export type CheckKind = "user" | "chair" | "conflict" | "wait" | "nested";

export type TaskChecksResponse = { checks: CheckInfo[] };
export type FeedbackRequest = { text: string };

export type RunStatus = "running" | "finished" | "failed" | "stopped" | "interrupted";

export type RunInfo = {
  id: number;
  taskId: number;
  /** Old runs can name a retired seat. */
  seat: AnySeatId;
  round: number;
  status: RunStatus;
  sessionId: string | null;
  worktreePath: string | null;
  exitCode: number | null;
  /** The seat's final message. */
  summary: string | null;
  /** The rt/ branch it worked on. */
  branch: string | null;
  /** The model and effort it ran with. Null = the CLI's default. */
  model: string | null;
  effort: Effort | null;
  /** Why that model and effort, in a few words. */
  routeWhy: string | null;
  /** What it used, as the seat reported it. Null = not reported. */
  tokens: TokenUsage | null;
  /** Files the run changed (from its first to its last commit), at most 200 of them. */
  files: ChangedFile[];
  /** How many more it changed than `files` lists. */
  moreFiles: number;
  /** Why it failed or what went wrong, in plain words. Null when all went fine. */
  error: string | null;
  /** Git refused to commit what the run left (git's reason); that work is only in the task's folder. Null = all committed. */
  commitError: string | null;
  /** The "## For the team" note it left, if any. */
  note: string | null;
  startedAt: string;
  endedAt: string | null;
};

/** Tokens a run used, as its seat reported them. Fields a seat doesn't report are null. */
export type TokenUsage = {
  input: number | null;
  output: number | null;
  /** Input tokens read from the cache (cheaper). */
  cached: number | null;
  /** Thinking or reasoning tokens, when counted apart from output. */
  reasoning: number | null;
  /** What this run would cost at API prices, when the seat says (Claude Code does). */
  costUsd: number | null;
};

/** One line of a run's log, already parsed from the seat's output. */
export type RunEventData =
  /** The seat's session started (claude's session_id, used to resume later). */
  | { kind: "session"; sessionId: string; model: string | null }
  /** Something the seat said. */
  | { kind: "text"; text: string }
  /** The seat used a tool. `summary` is short: a file path, a command. */
  | { kind: "tool"; toolId: string; name: string; summary: string }
  /** What the tool gave back, trimmed. */
  | { kind: "tool_result"; toolId: string; text: string; isError: boolean }
  /** Usage limits as the seat reports them (read in Step 10). */
  | { kind: "rate_limit"; info: unknown }
  /** The run's end, as the seat reports it. */
  | {
      kind: "result";
      ok: boolean;
      subtype: string;
      text: string;
      turns: number | null;
      durationMs: number | null;
      /** Tools the seat tried but wasn't allowed to use. */
      denied: string[];
      /** Files in its own folder the seat's program didn't let it write (Claude Code protects .husky, .vscode, .npmrc and others). */
      refusedFiles?: string[];
      /** Tokens used, when the seat reports them. */
      usage?: TokenUsage | null;
    }
  /** The "## For the team" block, saved as a shared note. */
  | { kind: "note"; text: string }
  /** Roundtable's own steps (worktree ready, committed, ...). */
  | { kind: "status"; text: string }
  | { kind: "error"; text: string }
  | { kind: "stderr"; text: string }
  /** An output line that wasn't JSON. */
  | { kind: "raw"; text: string };

export type RunEventKind = RunEventData["kind"];
export type RunEvent = RunEventData & { id: number; runId: number; ts: string };

export type StartTaskRequest = { seat?: SeatId };
export type StartTaskResponse = { task: TaskInfo; run: RunInfo };
export type TaskRunsResponse = { runs: RunInfo[] };
export type RunEventsResponse = { events: RunEvent[] };

/** git's name-status letter: A added, M modified, D deleted, R renamed, ... */
export type ChangedFile = { status: string; path: string };

/** GET /tasks/:id/changes: every file the task's branch changes, over all its rounds. */
export type TaskChanges = {
  files: ChangedFile[];
  /** How many more there are than `files` lists. */
  more: number;
  /** Compared with the base branch. False: that isn't possible (any more), so these are the files of its runs. */
  compared: boolean;
  branch: string | null;
};

// ---- Shared notes (A9) ----

export type NoteInfo = {
  id: number;
  tableId: number;
  taskId: number | null;
  runId: number | null;
  /** null = written by the user. Old notes can name a retired seat. */
  seat: AnySeatId | null;
  text: string;
  createdAt: string;
};

/** `total`: how many notes the table has. Without ?all=1, `notes` holds all of yours and the seats' latest. */
export type NotesResponse = { notes: NoteInfo[]; total: number };

/** POST /notes: a note from the user (seat null). Secrets are hidden before it is saved. */
export type CreateNoteRequest = { tableId: number; text: string };

/** POST /tables/:id/agents-md: AGENTS.md written into the table's folder (never committed by Roundtable). */
export type AgentsResponse = { path: string; created: boolean; changed: boolean };

// ---- Usage (Step 10, A10) ----

/** One usage window as the seat reported it. */
export type UsageWindow = {
  /** 0 to 100, how much of the window is used. */
  pct: number;
  /** When the window resets (ISO), if known. */
  resetsAt: string | null;
  /** The reset time has passed since this was read: the real number is lower now. */
  reset: boolean;
};

/** A used % as people read it. Rounded down, since the limits go by the exact number: 100% is only shown when it is used up. */
export function shownPct(pct: number): number {
  return Math.floor(pct);
}

export type SeatUsage = {
  fiveHour: UsageWindow | null;
  weekly: UsageWindow | null;
  /** When Roundtable read these numbers (ISO). */
  readAt: string;
  /** Where they came from, in plain words ("Claude Code's last run", "agy usage"). */
  source: string;
  /** The plan's limit is used up, but paid extra usage is on (Claude Code): runs still work. */
  extra?: boolean;
  /** The catalog models this account can use, when the CLI lists them (agy usage names its model groups). */
  models?: string[];
};

/** Whether a seat's program is on this computer and signed in, from the same look as the setup list. "unknown" counts as usable. */
export type SeatSetup = Pick<CheckItem, "status" | "fix" | "fixIsCommand">;

/**
 * GET /usage: runs today (from local midnight, across all tables) and, where a seat
 * reports it, its 5-hour and weekly usage. null = no reading yet.
 */
export type UsageResponse = {
  runsToday: Record<SeatId, number>;
  /** Calls to the Chair today (planning, checking), by the AI that answered. */
  chairToday: Record<SeatId, number>;
  seats: Record<SeatId, SeatUsage | null>;
  /** Seats out of usage right now (A10), and until when. null = it has usage. */
  out: Record<SeatId, SeatOut | null>;
  setup: Record<SeatId, SeatSetup>;
  /** Assign nothing new to a seat at or above this % (A10 "stop assigning at"). */
  stopAt: number;
  /** The alert levels per seat, in %, lowest first (A10, default 75 and 90). */
  alertLevels: Record<SeatId, number[]>;
};

/** What happens to a task whose seat is out of usage (A10 "limit fallback"). */
export const LIMIT_RULES = ["ask", "move", "wait"] as const;
export type LimitRule = (typeof LIMIT_RULES)[number];

/** A seat with no usage left: you said so ("I hit the limit"), a run hit its limit, or a meter is full. */
export type SeatOut = {
  /** When it comes back (ISO). null = when its window resets, not known yet. */
  until: string | null;
  /** In plain words: "You said so", "A run hit its limit", "Weekly at 100%". */
  reason: string;
  /** You ("I hit the limit") or a run's limit message set it, not a meter at 100%. "It's back" clears both. */
  manual: boolean;
};

/** The usage settings (A10), the same for every table: usage is per AI account. */
export type UsageSettings = {
  stopAt: number;
  alertLevels: Record<SeatId, number[]>;
};
export type UpdateUsageSettingsRequest = { stopAt?: number; alertLevels?: Partial<Record<SeatId, number[]>> };

/** POST /seats/:seat/limit: "I hit the limit" with a return time, or null for "It's back". */
export type HitLimitRequest = { until: string | null };

/** One usage alert on the right panel (A10): fires once per level per window. */
export type UsageAlert = {
  id: number;
  seat: SeatId;
  /** Which limit it is about; "out" = the seat is out of usage. */
  period: "five_hour" | "seven_day" | "out";
  /** The level in % it passed; 100 for "out of usage". */
  level: number;
  text: string;
  createdAt: string;
  /** When its window resets; the alert goes away then. */
  expiresAt: string | null;
};
export type AlertsResponse = { alerts: UsageAlert[] };

/** POST /tasks/:id/move-seat: hand a task waiting for a limit to another seat. */
export type MoveSeatRequest = { seat: SeatId };

/** The opt-in Claude Code usage bridge (A10): a status line that saves usage between runs. */
export type UsageBridgeInfo = {
  installed: boolean;
  /** Claude Code's settings file that the bridge changes. */
  settingsPath: string;
  /** The status line command you had before, which the bridge still runs. */
  previousCommand: string | null;
  /** Where the original settings file was copied before the change. */
  backupPath: string | null;
};

// ---- The Chair (Step 5, A8) ----

/** The router's pick for a task: shown on the card and in plan review. */
export type RouteInfo = {
  seat: SeatId;
  /** null = the CLI's default. */
  model: string | null;
  effort: Effort | null;
  /** The expected chance it passes the check, 0 to 1. */
  pass: number;
  /** Expected usage per success, in "lightest model of a seat = 1" units. */
  cost: number;
  /** One plain line: why this pick. */
  why: string;
};

/** One task in a goal plan, exactly as A8's schema names it. */
export type PlanTask = {
  /** "t1", "t2": what depends_on points at. */
  key: string;
  title: string;
  details: string;
  seat: SeatId;
  /** One line, shown on the card. */
  why_this_seat: string;
  acceptance: string[];
  depends_on: string[];
  /** What kind of work and how hard (the Chair says; Roundtable guesses if it doesn't). */
  kind?: TaskKind;
  difficulty?: Difficulty;
  /** Seats whose role rules this task out (the Chair says): the router leaves them out. */
  not_for?: SeatId[];
  /** A model or effort you pinned in plan review. Null or missing = picked per task. */
  model?: string | null;
  effort?: Effort | null;
  /** The router's pick, for showing. Not saved on the task: the pick is made again when it starts. */
  route?: RouteInfo;
};

/** What the Chair answers for a goal (A8). */
export type Plan = { summary: string; tasks: PlanTask[] };

/** The Chair's full version of one one-line task (A6). */
export type FillTask = {
  /** The existing task's id. */
  id: number;
  /** What you wrote. Missing on plans from older versions. */
  was?: string;
  title: string;
  details: string;
  seat: SeatId;
  why_this_seat: string;
  acceptance: string[];
  kind?: TaskKind;
  difficulty?: Difficulty;
  not_for?: SeatId[];
  model?: string | null;
  effort?: Effort | null;
  route?: RouteInfo;
};

/** What the Chair answers when filling in one-line tasks. */
export type FillPlan = { summary: string; tasks: FillTask[] };

export type PlanStatus = "planning" | "ready" | "approved" | "cancelled" | "failed";

type PlanBase = {
  id: number;
  tableId: number;
  /** What the user asked for. */
  goal: string;
  seat: SeatId;
  model: string | null;
  status: PlanStatus;
  error: string | null;
  createdAt: string;
  updatedAt: string;
};

export type PlanInfo =
  | (PlanBase & { kind: "goal"; draft: Plan | null })
  | (PlanBase & { kind: "fill"; draft: FillPlan | null });

export type ChatMessage = {
  id: number;
  tableId: number;
  role: "user" | "chair";
  text: string;
  planId: number | null;
  taskId: number | null;
  createdAt: string;
};

/** GET /chat: the latest messages, plus every plan they mention and every open plan. */
export type ChatResponse = { messages: ChatMessage[]; plans: PlanInfo[] };

export type ChatRequest = { tableId: number; text: string };
/** POST /chat: a goal starts a plan; "@seat ..." makes a quick task. */
export type ChatReply = { message: ChatMessage; plan?: PlanInfo; task?: TaskInfo };

/** POST /plans/:id/approve. `draft` is the plan as the user edited it; omit it to approve as is. */
export type ApprovePlanRequest = { draft?: Plan | FillPlan };
export type ApprovePlanResponse = { plan: PlanInfo; tasks: TaskInfo[] };

/** POST /plans/fill: ask the Chair to fill in one-line tasks. No ids = every one waiting. */
export type FillRequest = { tableId: number; taskIds?: number[] };

// ---- Phone notifications (Step 11, A11) ----

export const NOTIFY_EVENTS = ["pr_ready", "needs_you", "task_failed", "plan_done", "usage_alert", "seat_out"] as const;
export type NotifyEvent = (typeof NOTIFY_EVENTS)[number];

/** GET /notify: ntfy settings. The topic is a long random name, because anyone who knows it can read the pushes. */
export type NotifySettings = {
  on: boolean;
  /** The ntfy server, https://ntfy.sh unless you run your own. */
  server: string;
  topic: string;
  /** server + "/" + topic: open it (or scan its QR code) on the phone to subscribe. */
  subscribeUrl: string;
  events: Record<NotifyEvent, boolean>;
  /** The last push that failed, so Settings can say why. Cleared by the next one that works. */
  lastError: string | null;
  lastSentAt: string | null;
};

/** Sleep and wake (A13). */
export type PowerSettings = {
  /** Keep the computer from sleeping on idle while tasks are Working or Checking. On by default. */
  keepAwake: boolean;
  /** It is holding the computer awake right now. */
  active: boolean;
  /** This computer can be kept awake (Windows, macOS). */
  supported: boolean;
  /** The helper program didn't stay, so nothing holds the computer awake. */
  failed?: true;
};

export type UpdatePowerRequest = { keepAwake: boolean };

export type UpdateNotifySettingsRequest = {
  on?: boolean;
  server?: string;
  events?: Partial<Record<NotifyEvent, boolean>>;
  /** Make a new random topic (the old one stops getting pushes). */
  newTopic?: boolean;
};

// ---- Routing (seat, model and effort per task) ----

/** One row of GET /routing/stats: how a seat, model and effort did on a kind of task. */
export type RoutingStat = {
  seat: SeatId;
  model: string | null;
  effort: Effort | null;
  kind: TaskKind | null;
  /** Runs with a verdict (passed or failed). */
  runs: number;
  passed: number;
  /** Average tokens per run (input + output), where reported. */
  avgTokens: number | null;
  avgDurationMs: number | null;
};

export type RoutingStatsResponse = { stats: RoutingStat[]; total: number };

/** GET /models: the model catalog the pickers show, and where the names came from. */
export type ModelsResponse = { seats: Record<SeatId, SeatModels>; sources: Record<SeatId, string> };
