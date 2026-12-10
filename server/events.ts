// In-process event bus. Every change the page should see goes through here,
// and GET /api/events streams it to each open tab.
import { EventEmitter } from "node:events";
import type { ServerEvent } from "../shared/types.js";

export class EventBus {
  private readonly emitter = new EventEmitter();

  constructor() {
    // One listener per open tab; no meaningful cap.
    this.emitter.setMaxListeners(0);
  }

  publish(event: ServerEvent): void {
    this.emitter.emit("event", event);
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
