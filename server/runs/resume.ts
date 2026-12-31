// When to pick an interrupted run back up (A13). A run can be cut off two ways:
// Roundtable itself stopped (a crash, a restart, the computer turned off), or the
// computer slept and the seat's program died or went quiet. Either way the
// worktree keeps the work so far, and the seat can resume its own session with
// "You were interrupted". This file holds only the decision, so it can be tested
// without a real seat.
import type { RunStatus, TaskState } from "../../shared/types.js";

/** Why the run is being looked at. */
export type ResumeReason = "restart" | "wake-failed" | "wake-stalled";

/** Interrupted resumes in a row before Roundtable gives up and leaves the task in Failed. */
export const MAX_RESUMES = 2;
/** A run that fails this long after a wake is treated as an ordinary failure, not a sleep casualty. */
export const WAKE_WINDOW_MS = 10 * 60 * 1000;

export type ResumeInput = {
  reason: ResumeReason;
  /** The task's state now. Only a task in Failed is picked back up. */
  taskState: TaskState;
  /** The user pressed Stop: never resume. */
  stopped: boolean;
  /** Interrupted resumes already made in a row for this task. */
  attempts: number;
  /** The task has a worktree with the work so far. */
  hasWorktree: boolean;
  /** For the wake reasons: how long ago the computer woke up. */
  sinceWakeMs?: number;
};

export type ResumeDecision = { resume: true } | { resume: false; why: string };

export function resumeDecision(i: ResumeInput): ResumeDecision {
  if (i.stopped) return { resume: false, why: "it was stopped" };
  // A limit hook may already have moved it to Waiting for limit, or the user moved it.
  if (i.taskState !== "failed") return { resume: false, why: "the task has moved on" };
  if (!i.hasWorktree) return { resume: false, why: "it has no worktree to carry on in" };
  if (i.attempts >= MAX_RESUMES) return { resume: false, why: `it was already resumed ${i.attempts} times in a row` };
  if (i.reason === "wake-failed" && (i.sinceWakeMs === undefined || i.sinceWakeMs > WAKE_WINDOW_MS)) {
    return { resume: false, why: "it failed well after the computer woke up" };
  }
  return { resume: true };
}

/** The section TASK.md gets when a run picks up after an interruption (A13). */
export const INTERRUPTED_TEXT = "You were interrupted. Check the worktree and continue where you left off.";

/** The same for an AI that takes over from another one: it has no conversation to go on with. */
export const TAKEN_OVER_TEXT =
  "Another AI started on this task in this folder and was cut off. Look at what is there first (`git log`, `git status`, `git diff`), keep what is right, and finish the task.";

/** "No conversation found with session ID ...", "no rollout found for thread id ...", or a session too long to go on with. */
const SESSION_GONE =
  /\bno (?:such |saved )?(?:conversation|session|rollout|thread)s?\b.{0,40}\b(?:found|exists?)\b|\b(?:conversation|session|rollout|thread)\b.{0,120}\b(?:not found|(?:does|could|can)(?:n't| ?not) (?:exist|be found)|no longer exists|(?:has |was |is )?(?:expired|deleted))\b|\bprompt is too long\b|\bcontext (?:window|length)\b.{0,60}\b(?:exceed|full|too long|limit)/i;

/** How a program that resumed a session ended without finishing. */
export type ResumedEnd = {
  /** Its error output and the error it reported. */
  said: string;
  /** It named its session, so it got as far as opening it. */
  opened: boolean;
  /** It used a tool: it was going on with the work. */
  worked: boolean;
  /** Out of usage. */
  limit: boolean;
  /** Roundtable ended it (it went quiet after a wake). */
  ended: boolean;
};

/**
 * Is the session gone, so that only a fresh one can go on? Any other trouble (a crash, a
 * limit, no internet) leaves the session as it is, for the next run to resume.
 */
export function sessionGone(e: ResumedEnd): boolean {
  if (e.worked || e.limit || e.ended) return false;
  return !e.opened || SESSION_GONE.test(e.said);
}

/** One of a task's runs, newest first. */
export type EarlierRun = { seat: string; status: RunStatus; sessionId: string | null; pickup: boolean; limit: boolean };

/**
 * What a plain start goes on with: the last run was cut off (a limit, an error, Stop, a
 * restart) and work had begun. "resume": its AI goes on in its session. "fresh": the same
 * AI, but the session broke off twice in a row by itself, so it may be what is broken.
 * "taken-over": another AI takes the work over. null: nothing was cut off.
 */
export function goesOn(runs: readonly EarlierRun[], seat: string): "resume" | "fresh" | "taken-over" | null {
  const last = runs[0];
  if (!last || last.status === "finished" || last.status === "running") return null;
  if (!runs.some((r) => r.sessionId !== null)) return null;
  if (last.seat !== seat) return "taken-over";
  const broke = (r: EarlierRun | undefined) => r !== undefined && r.seat === seat && r.status === "failed" && !r.pickup && !r.limit && r.sessionId !== null;
  return broke(last) && broke(runs[1]) && last.sessionId === runs[1]?.sessionId ? "fresh" : "resume";
}
