// One place that knows how a task starts and stops: the run manager runs the
// seat, and the check loop counts as busy while it checks.
import type { RunInfo, SeatId, TaskInfo } from "../../shared/types.js";
import { RunError, type RunManager } from "./manager.js";

export type Starter = {
  /** Is a seat process (or a check) working on this task right now? */
  isActive: (taskId: number) => boolean;
  start: (taskId: number, pickedSeat?: SeatId) => { task: TaskInfo; run: RunInfo };
  /** Stops a run or a check. False when nothing was going. */
  stop: (taskId: number) => boolean;
};

/** What the starter needs from the check loop (Step 9): a check going counts as busy, and Stop stops it. */
export type CheckHooks = { isChecking: (taskId: number) => boolean; stop: (taskId: number) => boolean };

export function makeStarter(runs: RunManager, checks?: CheckHooks): Starter {
  return {
    isActive: (taskId) => runs.isActive(taskId) || (checks?.isChecking(taskId) ?? false),
    start: (taskId, pickedSeat) => {
      if (checks?.isChecking(taskId)) throw new RunError("This task is being checked. Wait for the check, or stop it first.", 409);
      return runs.start(taskId, pickedSeat);
    },
    stop: (taskId) => runs.stop(taskId) || (checks?.stop(taskId) ?? false),
  };
}
