// One place that knows which manager takes a task: the run manager for the
// automatic seats (Claude Code, the Antigravity CLI), the handoff manager for
// the seats the user carries work to (Gemini app, ChatGPT, Antigravity app).
import type { Database } from "better-sqlite3";
import { SEAT_INFO, type RunInfo, type SeatId, type TaskInfo } from "../../shared/types.js";
import { getTask } from "../db/tasks.js";
import type { HandoffManager } from "./handoffs.js";
import { RunError, type RunManager } from "./manager.js";

export type Starter = {
  /** Is a seat process working on this task right now? */
  isActive: (taskId: number) => boolean;
  start: (taskId: number, pickedSeat?: SeatId) => { task: TaskInfo; run: RunInfo };
  /** Stops a run, or cancels a waiting handoff. False when nothing was going. */
  stop: (taskId: number) => boolean;
};

/** What the starter needs from the check loop (Step 9): a check going counts as busy, and Stop stops it. */
export type CheckHooks = { isChecking: (taskId: number) => boolean; stop: (taskId: number) => boolean };

export function makeStarter(db: Database, runs: RunManager, handoffs: HandoffManager, checks?: CheckHooks): Starter {
  return {
    isActive: (taskId) => runs.isActive(taskId) || (checks?.isChecking(taskId) ?? false),
    start: (taskId, pickedSeat) => {
      if (checks?.isChecking(taskId)) throw new RunError("This task is being checked. Wait for the check, or stop it first.", 409);
      const seat = getTask(db, taskId)?.seat ?? pickedSeat ?? null;
      return seat !== null && SEAT_INFO[seat].mode !== "automatic" ? handoffs.start(taskId, pickedSeat) : runs.start(taskId, pickedSeat);
    },
    stop: (taskId) => runs.stop(taskId) || handoffs.stop(taskId) || (checks?.stop(taskId) ?? false),
  };
}
