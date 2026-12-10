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
};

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
export type ServerEvent = { type: "tasks"; tableId: number } | { type: "table"; tableId: number };

// ---- Usage (placeholder until Step 10) ----

/** GET /usage: what Roundtable can count itself. Runs today counts from local midnight, across all tables. */
export type UsageResponse = { runsToday: Record<SeatId, number> };
