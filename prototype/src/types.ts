// Types for the prototype. Names follow PLAN.md (A4, A5, A7) so they can move
// into shared/types.ts in the real app.

export type SeatId = "claude" | "agy" | "agy-app" | "gemini-app" | "chatgpt";
export type SeatMode = "automatic" | "hands-on" | "handoff";

/** Task states from PLAN.md A7. */
export type TaskState =
  | "working"
  | "checking"
  | "needs_you"
  | "review"
  | "waiting_for_limit"
  | "todo"
  | "done"
  | "failed";

export type UsageWindow = {
  label: string; // "5-hour" | "Weekly"
  usedPct: number; // 0..100
  resetsAt: string; // display text, e.g. "11:40 PM"
};

export type Seat = {
  id: SeatId;
  name: string;
  role: string;
  mode: SeatMode;
  enabled: boolean;
  signedIn: boolean | "n/a";
  isChair?: boolean;
  /** Automatic seats with readable usage. */
  windows?: UsageWindow[];
  runsToday?: number;
  /** Set when the seat is out of usage. */
  outUntil?: string | null;
  /** Seats Roundtable can't measure get the "I hit the limit" button. */
  canMeasure: boolean;
};

export type CheckRound = {
  round: number;
  command: { ok: boolean; summary: string };
  chair: { pass: boolean; problems: string[]; feedback?: string } | null;
  at: string;
};

export type LogLine = { t: string; kind: "info" | "tool" | "seat" | "check" | "warn" | "error"; text: string };

export type Task = {
  id: number;
  title: string;
  details: string;
  seat: SeatId | null;
  state: TaskState;
  acceptance: string[];
  round: number; // current round in the check loop (0 = not started)
  maxRounds: number;
  branch?: string;
  pr?: { number: number; url: string; files: number; additions: number; deletions: number };
  issue?: { number: number; imported: boolean };
  dependsOn: number[];
  queued?: boolean;
  chairWillFill?: boolean; // "Chair will fill in the details" tag
  checker: "chair" | "me";
  checks: CheckRound[];
  log: LogLine[];
  diff?: { file: string; add: number; del: number }[];
  whyThisSeat?: string;
  updated: string; // display text
  failReason?: string;
  limitChoice?: "wait"; // user chose Wait on the limit card
  handoffPrompt?: string;
  mergedAt?: string;
};

export type Note = { id: number; at: string; seat: SeatId | "you"; taskId?: number; text: string };

export type Alert = { id: string; level: "attention" | "danger"; seat: SeatId; text: string; at: string };

export type ChatMessage =
  | { id: number; from: "you"; text: string; at: string }
  | { id: number; from: "chair"; text: string; at: string; planId?: number }
  | { id: number; from: "system"; text: string; at: string };

export type PlanTask = {
  key: string;
  title: string;
  details: string;
  seat: SeatId;
  why_this_seat: string;
  acceptance: string[];
  depends_on: string[];
};

/** The Chair's plan, same shape as PLAN.md A8. */
export type Plan = {
  id: number;
  goal: string;
  summary: string;
  tasks: PlanTask[];
  status: "planning" | "ready" | "approved" | "cancelled";
};

export type Table = {
  name: string;
  repo: string;
  branch: string;
  openPrs: number;
};
