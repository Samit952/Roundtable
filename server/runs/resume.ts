// When to pick an interrupted run back up (A13). A run can be cut off two ways:
// Roundtable itself stopped (a crash, a restart, the computer turned off), or the
// computer slept and the seat's program died or went quiet. Either way the
// worktree keeps the work so far, and the seat can resume its own session with
// "You were interrupted". This file holds only the decision, so it can be tested
// without a real seat.
import type { TaskState } from "../../shared/types.js";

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
