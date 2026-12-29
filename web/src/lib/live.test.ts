import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LOOK_MS, keepLive, type LiveStatus } from "./live.ts";

/** A line the test can speak through. */
class FakeLine {
  readyState = 1;
  private readonly handlers = new Map<string, (e: Event) => void>();
  addEventListener(type: string, f: (e: Event) => void) {
    this.handlers.set(type, f);
  }
  close() {
    this.readyState = 2;
  }
  say(type: string, data = "{}") {
    this.handlers.get(type)?.({ data } as unknown as Event);
  }
}

function setup() {
  const lines: FakeLine[] = [];
  const seen = { status: "" as LiveStatus | "", fetched: 0, changes: [] as string[], answer: "ok" as "ok" | "signed-out" | "gone", visible: true };
  const live = keepLive({
    open: () => {
      const l = new FakeLine();
      lines.push(l);
      return l as unknown as EventSource;
    },
    ask: async () => seen.answer,
    refetchAll: () => seen.fetched++,
    onChange: (d) => seen.changes.push(d),
    onStatus: (s) => (seen.status = s),
    visible: () => seen.visible,
  });
  const last = () => lines.at(-1)!;
  return { lines, seen, live, last };
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe("live updates", () => {
  it("fetches everything on every new line, then what the events say", () => {
    const { seen, last } = setup();
    expect(seen.status).toBe("connecting");
    last().say("ready");
    last().say("change", "tasks");
    expect(seen).toMatchObject({ status: "live", fetched: 1, changes: ["tasks"] });
  });

  it("gives its line to the other tabs, looks by itself, and takes one again when you come back", async () => {
    const { lines, seen, live, last } = setup();
    last().say("ready");
    last().say("rest");
    expect(last().readyState).toBe(2);
    await vi.advanceTimersByTimeAsync(LOOK_MS);
    expect(seen).toMatchObject({ status: "live", fetched: 2 });
    seen.visible = false;
    await vi.advanceTimersByTimeAsync(LOOK_MS * 5);
    expect(seen.fetched).toBe(2);
    expect(lines.length).toBe(1);
    live.wake();
    expect(lines.length).toBe(2);
    last().say("ready");
    expect(seen.fetched).toBe(3);
    live.wake(); // has a line already
    expect(lines.length).toBe(2);
  });

  it("notices a server that stopped while it rests", async () => {
    const { seen, last } = setup();
    last().say("rest");
    seen.answer = "gone";
    await vi.advanceTimersByTimeAsync(LOOK_MS);
    expect(seen.status).toBe("reconnecting");
  });

  it("says that the page needs the new link, and goes on once another tab has it", async () => {
    const { lines, seen, last } = setup();
    last().say("ready");
    last().say("error"); // lost: the browser tries again by itself
    expect(seen.status).toBe("reconnecting");
    seen.answer = "signed-out";
    last().readyState = 2; // refused: it doesn't
    last().say("error");
    await vi.advanceTimersByTimeAsync(0);
    expect(seen.status).toBe("signed-out");
    await vi.advanceTimersByTimeAsync(LOOK_MS);
    expect(lines.length).toBe(2);
    last().say("ready");
    expect(seen.status).toBe("live");
  });

  it("ends with the page", async () => {
    const { lines, live, last } = setup();
    live.stop();
    expect(last().readyState).toBe(2);
    last().say("error");
    await vi.advanceTimersByTimeAsync(LOOK_MS * 2);
    expect(lines.length).toBe(1);
  });
});
