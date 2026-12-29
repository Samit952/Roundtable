// In-process event bus. Every change the page should see goes through here,
// and GET /api/events streams it to each open tab.
import { EventEmitter } from "node:events";
import type { ServerEvent } from "../shared/types.js";
import { savingProblem } from "./db/saver.js";

export class EventBus {
  private readonly emitter = new EventEmitter();

  constructor() {
    // One listener per open tab; no meaningful cap.
    this.emitter.setMaxListeners(0);
  }

  /** Tells every listener. One that fails stops neither the others nor the work that published. */
  publish(event: ServerEvent): void {
    for (const listener of this.emitter.listeners("event") as ((event: ServerEvent) => void)[]) {
      try {
        listener(event);
      } catch (err) {
        console.error(savingProblem(err) ?? `Couldn't react to a change (${event.type}): ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  /** Returns the function that unsubscribes. */
  subscribe(listener: (event: ServerEvent) => void): () => void {
    this.emitter.on("event", listener);
    return () => this.emitter.off("event", listener);
  }

  listenerCount(): number {
    return this.emitter.listenerCount("event");
  }
}
