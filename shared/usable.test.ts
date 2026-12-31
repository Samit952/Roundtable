import { describe, expect, it } from "vitest";
import type { SeatId, SeatUsage } from "./types.js";
import { assignableSeats, problemText, seatProblem, type SeatView } from "./usable.js";

const table = (on: SeatId[] = ["claude", "agy", "codex"]) => ({ seats: (["claude", "agy", "codex"] as const).map((seat) => ({ seat, enabled: on.includes(seat) })) });
const used = (pct: number): SeatUsage => ({ fiveHour: null, weekly: { pct, resetsAt: null, reset: false }, readAt: "", source: "" });
const OUT = { until: null, reason: "", manual: true };
const view = (o: Partial<{ [K in keyof SeatView]: SeatView[K] extends number ? number : Partial<SeatView[K]> }> = {}): SeatView => ({
  seats: { claude: null, agy: null, codex: null, ...(o.seats as object) },
  out: { claude: null, agy: null, codex: null, ...(o.out as object) },
  setup: { claude: { status: "ok" }, agy: { status: "ok" }, codex: { status: "ok" }, ...(o.setup as object) },
  stopAt: 90,
});

describe("seatProblem", () => {
  it("names the first thing in the way", () => {
    const all = view({ out: { claude: OUT }, setup: { claude: { status: "signed-out", fix: "claude auth login", fixIsCommand: true } }, seats: { claude: used(100) } });
    expect(seatProblem("claude", table(["agy"]), all)?.why).toBe("off");
    const p = seatProblem("claude", table(), all);
    expect(p?.why).toBe("signed-out");
    expect(p && problemText(p)).toBe("Claude Code isn't signed in. Run this in a terminal: claude auth login");
    expect(seatProblem("claude", table(), view({ setup: { claude: { status: "missing" } } }))?.why).toBe("missing");
    expect(seatProblem("claude", table(), view({ out: { claude: OUT }, seats: { claude: used(100) } }))?.why).toBe("out");
    expect(seatProblem("claude", table(), view({ seats: { claude: used(90) } }))).toEqual({ why: "full", text: "Claude Code has used 90% of its limit." });
    expect(seatProblem("claude", table(), view({ setup: { claude: { status: "unknown" } } }))).toBeNull();
    expect(seatProblem("claude", table(), undefined)).toBeNull();
  });
});

describe("assignableSeats", () => {
  it("leaves out seats that are off or full, unless every seat is full", () => {
    expect(assignableSeats(table(["claude", "agy"]), view())).toEqual(["claude", "agy"]);
    expect(assignableSeats(table(["claude", "agy"]), view({ seats: { claude: used(95) } }))).toEqual(["agy"]);
    expect(assignableSeats(table(["claude", "agy"]), view({ seats: { claude: used(95), agy: used(91) } }))).toEqual(["claude", "agy"]);
  });

  it("prefers a nearly full AI to one that is out, and either to one that can't run", () => {
    const setup = { agy: { status: "missing" as const } };
    expect(assignableSeats(table(), view({ out: { claude: OUT }, seats: { codex: used(91) }, setup }))).toEqual(["codex"]);
    expect(assignableSeats(table(), view({ out: { claude: OUT, codex: OUT }, setup }))).toEqual(["claude", "codex"]);
    expect(assignableSeats(table(["agy"]), view({ setup }))).toEqual(["agy"]);
  });
});
