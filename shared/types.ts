// Types shared by the server and the web app.

export const SEAT_IDS = ["claude", "agy", "agy-app", "gemini-app", "chatgpt"] as const;
export type SeatId = (typeof SEAT_IDS)[number];

export type SeatMode = "automatic" | "hands-on" | "handoff";

/** Seats that can run on their own, so they can be the Chair (A4). */
export const CHAIR_SEATS = ["claude", "agy"] as const satisfies readonly SeatId[];
export type ChairSeat = (typeof CHAIR_SEATS)[number];

/** Static facts about each seat (A5). */
export const SEAT_INFO: Record<SeatId, { name: string; mode: SeatMode; defaultRole: string; enabledByDefault: boolean }> = {
  claude: { name: "Claude Code", mode: "automatic", defaultRole: "Website and app code", enabledByDefault: true },
  agy: { name: "Antigravity CLI", mode: "automatic", defaultRole: "Videos, media scripts, Gemini-model work", enabledByDefault: true },
  "agy-app": { name: "Antigravity app", mode: "hands-on", defaultRole: "Videos and media, when you want to steer", enabledByDefault: true },
  "gemini-app": { name: "Gemini app", mode: "handoff", defaultRole: "Research, ideas, captions", enabledByDefault: true },
  chatgpt: { name: "ChatGPT", mode: "handoff", defaultRole: "Small extra jobs", enabledByDefault: false },
};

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

/** The moves a task may make, edge for edge from the A7 diagram. */
export const TASK_TRANSITIONS: Record<TaskState, readonly TaskState[]> = {
  todo: ["working", "waiting_for_limit"],
  waiting_for_limit: ["todo"],
  working: ["checking", "failed"],
  checking: ["working", "needs_you", "review"],
  needs_you: ["working", "review"],
  review: ["done", "working"],
  failed: ["todo"],
  done: [],
};

export function canMove(from: TaskState, to: TaskState): boolean {
  return TASK_TRANSITIONS[from].includes(to);
}

export type HealthResponse = {
  ok: true;
  name: "roundtable";
  version: string;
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
};

export const CHECK_IDS = ["git", "gh", "claude", "agy", "agy-app", "gemini-app", "chatgpt"] as const;
export type CheckId = (typeof CHECK_IDS)[number];

export type CheckStatus = "ok" | "missing" | "signed-out" | "unknown";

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
};

export type TableInfo = {
  id: number;
  name: string;
  path: string;
  githubRepo: string | null;
  baseBranch: string;
  chairSeat: ChairSeat;
  /** Check-loop rounds before a task goes to Needs you (A8). */
  maxRounds: number;
  createdAt: string;
  seats: SeatConfig[];
};

export type TablesResponse = { tables: TableInfo[] };

export type ConnectRequest = { path: string };
export type CloneRequest = { url: string; parentDir: string };
export type UpdateTableRequest = { chairSeat?: ChairSeat; seats?: SeatConfig[] };

/** POST /tables answers either with the table or with "this folder needs git init first". */
export type ConnectResponse = { table: TableInfo } | { needsInit: true; path: string };

export type PickFolderResponse = { path: string | null };

// ---- Tasks (Step 3) ----

export type TaskInfo = {
  id: number;
  tableId: number;
  title: string;
  details: string;
  /** null = "let the Chair pick". */
  seat: SeatId | null;
  whyThisSeat: string | null;
  state: TaskState;
  acceptance: string[];
  /** Ids of tasks that must finish first ("this task waits for those"). */
  dependsOn: number[];
  round: number;
  branch: string | null;
  prUrl: string | null;
  /** A one-line task: the Chair fills in the title, details, seat and done-when later. */
  chairFills: boolean;
  /** The task's latest run, if it has had one. */
  runId: number | null;
  /** True while a seat process is working on it (Stop is possible). */
  running: boolean;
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
};

// ---- Live updates (GET /api/events, Server-Sent Events) ----

/** Something changed; the page refetches what the event names. */
export type ServerEvent =
  | { type: "tasks"; tableId: number }
  | { type: "table"; tableId: number }
  /** A run has new log events: fetch them with GET /runs/:id/events?after=. */
  | { type: "run"; tableId: number; taskId: number; runId: number }
  /** A shared note was added. */
  | { type: "notes"; tableId: number };

// ---- Runs (Step 4) ----

/** Seats Roundtable can start by itself today. agy joins in Step 6. */
export const STARTABLE_SEATS = ["claude"] as const satisfies readonly SeatId[];
export type StartableSeat = (typeof STARTABLE_SEATS)[number];

export function canStartSeat(seat: SeatId | null): seat is StartableSeat {
  return seat !== null && (STARTABLE_SEATS as readonly string[]).includes(seat);
}

/**
 * Task states a run can start from: every state with a Working arrow in A7,
 * plus Failed (which goes back through To do). Starting again reuses the worktree.
 */
export const STARTABLE_STATES = ["todo", "failed", "checking", "needs_you", "review"] as const satisfies readonly TaskState[];

export type RunStatus = "running" | "finished" | "failed" | "stopped" | "interrupted";

export type RunInfo = {
  id: number;
  taskId: number;
  seat: SeatId;
  round: number;
  status: RunStatus;
  sessionId: string | null;
  worktreePath: string | null;
  exitCode: number | null;
  /** The seat's final message. */
  summary: string | null;
  /** The rt/ branch it worked on. */
  branch: string | null;
  /** Files the run changed (from its first to its last commit). */
  files: ChangedFile[];
  /** Why it failed or what went wrong, in plain words. Null when all went fine. */
  error: string | null;
  /** The "## For the team" note it left, if any. */
  note: string | null;
  startedAt: string;
  endedAt: string | null;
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

export type StartTaskRequest = { seat?: StartableSeat };
export type StartTaskResponse = { task: TaskInfo; run: RunInfo };
export type TaskRunsResponse = { runs: RunInfo[] };
export type RunEventsResponse = { events: RunEvent[] };

/** git's name-status letter: A added, M modified, D deleted, R renamed, ... */
export type ChangedFile = { status: string; path: string };

// ---- Shared notes (A9) ----

export type NoteInfo = {
  id: number;
  tableId: number;
  taskId: number | null;
  runId: number | null;
  /** null = written by the user. */
  seat: SeatId | null;
  text: string;
  createdAt: string;
};

export type NotesResponse = { notes: NoteInfo[] };

// ---- Usage (placeholder until Step 10) ----

/** GET /usage: what Roundtable can count itself. Runs today counts from local midnight, across all tables. */
export type UsageResponse = { runsToday: Record<SeatId, number> };
