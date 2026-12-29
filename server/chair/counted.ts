// The Chair uses up the same limits as the runs of its AI, so its calls are counted too.
import type { Database } from "better-sqlite3";
import { addChairCall } from "../db/usage.js";
import type { EventBus } from "../events.js";
import type { ChairCall } from "./runner.js";

/** The same call, saved with the usage numbers that came with the answer. */
export function countedCall(db: Database, bus: EventBus, call: ChairCall): ChairCall {
  return async (input) => {
    const answer = await call(input);
    if (answer.ok || !answer.notStarted) {
      try {
        addChairCall(db, input.seat ?? "claude", answer.rateLimit ?? null);
        bus.publish({ type: "usage" });
      } catch (err) {
        // Only a count: never a reason to lose the answer.
        console.error("Couldn't count a Chair call:", err instanceof Error ? err.message : err);
      }
    }
    return answer;
  };
}
