// One place that knows how a task starts and stops: the run manager runs the
// seat, the check loop counts as busy while it checks, and the usage limits
// (A10) hold or move a task whose seat is out of usage.
import type { RunInfo, SeatId, TaskInfo } from "../../shared/types.js";
import { RunError, type RunManager, type StartOptions } from "./manager.js";

export type Starter = {
  /** Is a seat process (or a check) working on this task right now? */
  isActive: (taskId: number) => boolean;
  start: (taskId: number, pickedSeat?: SeatId, opts?: StartOptions) => { task: TaskInfo; run: RunInfo };
  /** Stops a run or a check. False when nothing was going. */
  stop: (taskId: number) => boolean;
};

/** What the starter needs from the check loop (Step 9): a check going counts as busy, and Stop stops it. */
export type CheckHooks = { isChecking: (taskId: number) => boolean; stop: (taskId: number) => boolean };

/**
 * What the starter needs from the usage limits (Step 10): before a start, the seat to
 * use (the same or the one the task moved to), or a LimitWait thrown after the task
 * moved to Waiting for limit.
 */
export type LimitGate = { gate: (taskId: number, pickedSeat?: SeatId) => SeatId | undefined };

export function makeStarter(runs: RunManager, checks?: CheckHooks, limits?: LimitGate): Starter {
  return {
    isActive: (taskId) => runs.isActive(taskId) || (checks?.isChecking(taskId) ?? false),
    start: (taskId, pickedSeat, opts) => {
      if (checks?.isChecking(taskId)) throw new RunError("This task is being checked. Wait for the check, or stop it first.", 409);
      if (runs.isActive(taskId)) throw new RunError("This task is already running", 409);
      const seat = limits ? limits.gate(taskId, pickedSeat) : pickedSeat;
      return runs.start(taskId, seat, opts);
    },
    stop: (taskId) => runs.stop(taskId) || (checks?.stop(taskId) ?? false),
  };
}
