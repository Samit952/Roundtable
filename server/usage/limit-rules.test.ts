import { describe, expect, it } from "vitest";
import type { SeatOut, SeatUsage } from "../../shared/types.js";
import { dueAlerts, isLimitText, limitResetFromText, pickMoveSeat, seatOut } from "./limit-rules.js";
import { highestUse } from "./readings.js";

const NOW = new Date("2026-12-12T15:00:00.000Z");
const later = (h: number) => new Date(NOW.getTime() + h * 3_600_000).toISOString();

function usage(five: number | null, week: number | null, fiveReset = later(2), weekReset = later(48)): SeatUsage {
  return {
    fiveHour: five === null ? null : { pct: five, resetsAt: fiveReset, reset: false },
    weekly: week === null ? null : { pct: week, resetsAt: weekReset, reset: false },
    readAt: NOW.toISOString(),
    source: "test",
  };
}
const none = { claude: null, agy: null, codex: null };

describe("seatOut", () => {
  it("is out while a saved time is ahead, and back once it passed", () => {
    expect(seatOut(null, { until: later(1), reason: "You said so", manual: true }, NOW)).toEqual({ until: later(1), reason: "You said so", manual: true });
    expect(seatOut(null, { until: later(-1), reason: "You said so", manual: true }, NOW)).toBeNull();
  });

  it("is out when a window is at 100% and hasn't reset, until the latest such reset", () => {
    expect(seatOut(usage(100, 40), undefined, NOW)).toEqual({ until: later(2), reason: "5-hour usage at 100%", manual: false });
    expect(seatOut(usage(100, 100), undefined, NOW)?.until).toBe(later(48));
    expect(seatOut(usage(99, 40), undefined, NOW)).toBeNull();
    const reset = usage(100, 40);
    if (reset.fiveHour) reset.fiveHour.reset = true;
    expect(seatOut(reset, undefined, NOW)).toBeNull();
  });
});

describe("limit messages", () => {
  it("tells limit errors from other failures", () => {
    expect(isLimitText("Claude AI usage limit reached|1765555200")).toBe(true);
    expect(isLimitText("You've hit your limit · resets 4pm")).toBe(true);
    expect(isLimitText("RESOURCE_EXHAUSTED: quota exceeded for model")).toBe(true);
    expect(isLimitText("429 Too Many Requests")).toBe(true);
    expect(isLimitText("Codex CLI exited with code 1. TypeError: x is undefined")).toBe(false);
    expect(isLimitText("HTTP 429")).toBe(true);
    expect(isLimitText("Error: Build failed at app.ts line 429")).toBe(false);
  });

  it("reads when the seat comes back", () => {
    expect(limitResetFromText("Claude AI usage limit reached|1765555200", NOW)).toBe(new Date(1765555200 * 1000).toISOString());
    expect(limitResetFromText("Rate limited. Try again in 3 hours.", NOW)).toBe(later(3));
    expect(limitResetFromText("quota exceeded, retry in 30 minutes", NOW)).toBe(later(0.5));
    expect(limitResetFromText("Limit resets at 2026-12-13T01:00:00Z", NOW)).toBe("2026-12-13T01:00:00.000Z");
    expect(limitResetFromText("usage limit reached", NOW)).toBeNull();
    const at = limitResetFromText("You've hit your limit · resets 4pm", NOW);
    expect(at).not.toBeNull();
    const d = new Date(at as string);
    expect(d.getHours()).toBe(16);
    expect(d.getTime()).toBeGreaterThan(NOW.getTime());
  });
});

describe("pickMoveSeat", () => {
  const out = (o: Partial<Record<"claude" | "agy" | "codex", SeatOut>> = {}) => ({ ...none, ...o });
  it("picks the enabled seat with the most room, skipping full and out seats", () => {
    const u = { claude: usage(95, 50), agy: usage(30, 60), codex: null };
    expect(pickMoveSeat("claude", ["claude", "agy", "codex"], u, out(), 90, highestUse)).toBe("codex");
    const lighter = { ...u, agy: usage(10, 20) };
    expect(pickMoveSeat("claude", ["claude", "agy", "codex"], lighter, out(), 90, highestUse)).toBe("agy");
    expect(pickMoveSeat("claude", ["claude", "agy"], { ...u, agy: usage(92, 10) }, out(), 90, highestUse)).toBeNull();
    expect(pickMoveSeat("agy", ["claude", "agy", "codex"], { ...u, claude: usage(10, 10) }, out({ claude: { until: later(1), reason: "", manual: true } }), 90, highestUse)).toBe("codex");
  });
});

describe("dueAlerts", () => {
  const levels = { claude: [75, 90], agy: [75, 90], codex: [75, 90] };
  it("lists every level a window passed, keyed by the window's reset time", () => {
    const due = dueAlerts({ ...none, claude: usage(92, 40) }, none, levels);
    expect(due.map((a) => [a.period, a.level, a.periodKey])).toEqual([
      ["five_hour", 75, later(2)],
      ["five_hour", 90, later(2)],
    ]);
    expect(due[1]?.text).toBe("Claude Code has used 92% of its 5-hour limit (alert at 90%).");
  });

  it("adds an out-of-usage alert, and nothing for a window that reset", () => {
    const reset = usage(95, null);
    if (reset.fiveHour) reset.fiveHour.reset = true;
    const due = dueAlerts({ ...none, agy: reset }, { ...none, codex: { until: later(1), reason: "You said it hit its limit", manual: true } }, levels);
    expect(due).toHaveLength(1);
    expect(due[0]).toMatchObject({ seat: "codex", period: "out", level: 100, expiresAt: later(1) });
  });
});
