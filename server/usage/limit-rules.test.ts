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
    const stamp = Math.floor(new Date(later(3)).getTime() / 1000);
    expect(limitResetFromText(`Claude AI usage limit reached|${stamp}`, NOW)).toBe(later(3));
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

describe("limit messages, one by one", () => {
  it.each([
    // Claude Code
    "You've hit your session limit · resets 3:45pm",
    "You've hit your session limit",
    "You\u2019ve hit your weekly limit · resets Mon 12:00am",
    "You've hit your Opus limit · resets 3:45pm",
    "You've hit your Sonnet limit",
    "You've reached your Opus 5 limit",
    "You've hit your monthly spend limit",
    "You've hit your individual spend limit · resets Jan 1 at 12am",
    "You've reached your organization's monthly usage limit",
    "You've hit your limit · resets 4pm",
    "Claude usage limit reached. Your limit will reset at 3pm (America/New_York).",
    "Claude AI usage limit reached|1765555200",
    "5-hour limit reached ∙ resets 3pm",
    "Weekly limit reached ∙ resets Mon 12:00am",
    "You're out of extra usage · resets 3pm",
    "You've used 100% of your weekly limit · weekly limit reached",
    "Your request to https://api.openai.com/v1/responses failed with status 429",
    "Spending cap reached · resets Jan 1, 12am",
    "You've hit your org's monthly spend limit",
    "Credit balance is too low",
    "Request rejected (429)",
    "API Error: 429 {\"type\":\"error\",\"error\":{\"type\":\"rate_limit_error\"}}",
    "This request would exceed your account's rate limit. Please try again later.",
    // Codex CLI
    "You've hit your usage limit. Upgrade to Plus to continue using Codex, or try again at 3:05 PM.",
    "You've hit your usage limit for gpt-6.3-astra. Try again at Jan 2nd, 2027 9:12 AM.",
    "exceeded retry limit, last status: 429 Too Many Requests",
    "unexpected status 429 Too Many Requests: slow down, url: https://chatgpt.com/backend-api/codex/responses",
    "Rate limit reached for gpt-6.2-sol on tokens per min (TPM). Please try again in 1.242s.",
    "Quota exceeded. Check your plan and billing details.",
    "You exceeded your current quota, please check your plan and billing details.",
    "insufficient_quota",
    "Your workspace is out of credits. Ask your workspace owner to refill.",
    "You've reached your 5-hour message limit. Try again after 3:05 PM.",
    "You've reached the weekly limit for Codex. Your limit resets on January 4.",
    "You have hit the usage limit for your plan.",
    // Antigravity CLI
    "Individual quota reached. Resets in 45m.",
    "You have exhausted your capacity on this model. Your quota will reset after 21h17m41s.",
    "RESOURCE_EXHAUSTED: Quota exceeded for quota metric",
    "Model quota limit exceeded",
    "You have reached the quota limit for Gemini 4 Neon. You can resume using this model at 1/2/2027, 5:14:47 PM.",
    "You've run out of AI credits. Credits refresh on Jan 5.",
  ])("is a limit: %s", (text) => expect(isLimitText(text)).toBe(true));

  it.each([
    "API Error: Server is temporarily limiting requests (not your usage limit) · Rate limited",
    "Context limit reached · /compact or /clear to continue",
    "Prompt is too long",
    "API Error: 529 Overloaded",
    "Reached the turn limit (30 turns)",
    "File size limit reached",
    "The test has reached the limit of 5 retries",
    "You have reached the turn limit",
    "Output token limit reached",
    "429 RESOURCE_EXHAUSTED: No capacity available for model gemini-4-neon on the server",
    "npm error code E429\nnpm error 429 Too Many Requests - GET https://registry.npmjs.org/left-pad",
    "FAIL src/rate-limit.test.ts > allows 100 requests",
    "I was still adding the rate limit middleware.",
    "warning: github rate limit is low",
    "EDQUOT: disk quota exceeded, write",
    "Error: Build failed at app.ts line 429",
    "The page shows how much usage is left before the weekly reset",
    "TypeError: x is undefined",
    "Approaching usage limit · resets at 7pm",
    "You've used 90% of your weekly limit · resets Oct 9 at 5pm",
    "gh: API rate limit exceeded for user ID 1. (HTTP 403)",
    "fatal: unable to access 'https://github.com/me/demo/': The requested URL returned error: 429",
  ])("isn't a limit: %s", (text) => expect(isLimitText(text)).toBe(false));
});

describe("when a limit message says the seat is back", () => {
  // Tuesday, 1 PM on this computer's own clock.
  const now = new Date(2026, 11, 29, 13, 0, 0);
  const local = (day: number, hour: number, minute = 0, month = 11, year = 2026) => new Date(year, month, day, hour, minute).toISOString();
  const after = (ms: number) => new Date(now.getTime() + ms).toISOString();
  const H = 3_600_000;

  it.each<[string, string | null]>([
    ["You've hit your session limit · resets 3:45pm", local(29, 15, 45)],
    ["Session limit reached · resets 4pm", local(29, 16)],
    ["You've hit your session limit · resets 9am", local(30, 9)],
    ["limit reached, resets at 16:00", local(29, 16)],
    ["You've hit your weekly limit · resets Mon 4pm", local(4, 16, 0, 0, 2027)],
    ["You've hit your weekly limit · resets Tue 12:00am", local(5, 0, 0, 0, 2027)],
    ["You've hit your weekly limit · resets Thursday at 9:30 a.m.", local(31, 9, 30)],
    ["Claude usage limit reached. Your limit resets Dec 31 at 4pm", local(31, 16)],
    ["You have reached the quota limit for Gemini 4 Neon. You can resume using this model at 1/2/2027, 5:14:47 PM.", local(2, 17, 14, 0, 2027)],
    ["You have reached the quota limit for Gemini 4 Neon. You can resume using this model at 30/12/2026, 17:14:47.", local(30, 17, 14)],
    ["You have reached the quota limit for Gemini 4 Neon. You can resume using this model at 02/01/2027, 17:14:47.", local(2, 17, 14, 0, 2027)],
    ["Baseline quota reached. Your quota refreshes in 3 hours, 12 minutes.", after(3.2 * H)],
    [`{"type":"usage_limit_reached","message":"The usage limit has been reached","resets_at":${(now.getTime() + 2 * H) / 1000}}`, after(2 * H)],
    ['{"type":"usage_limit_reached","message":"The usage limit has been reached","resets_in_seconds":7200}', after(2 * H)],
    ["Your limit resets Jan 3, 10am", local(3, 10, 0, 0, 2027)],
    ["limit resets tomorrow at 9am", local(30, 9)],
    ["You've hit your usage limit. Upgrade to Plus, or try again at 4:05 PM.", local(29, 16, 5)],
    ["You've hit your usage limit. Try again at Jan 2nd, 2027 9:12 AM.", local(2, 9, 12, 0, 2027)],
    ["rate limit: try again in 1h30m", after(1.5 * H)],
    ["usage limit reached, try again in 2 days 3 hours", after(51 * H)],
    ["You've hit your usage limit. Try again in 3 days 2 hours 5 minutes.", after(74 * H + 5 * 60_000)],
    ["Your quota will reset after 21h17m41s.", after(((21 * 60 + 17) * 60 + 41) * 1000)],
    ["429 Too Many Requests, retry after 30 seconds", after(30_000)],
    ["Please try again in 1.242s.", after(1242)],
    ["Please try again in 620ms.", after(620)],
    ["Individual quota reached. Resets in 45m.", after(0.75 * H)],
    ["limit resets 2026-12-31T21:00:00Z", "2026-12-31T21:00:00.000Z"],
    // A time zone in brackets is the message's, whatever this computer's is.
    ["You've hit your limit · resets 4pm (UTC)", new Date(Date.UTC(2026, 11, 29, 16) > now.getTime() ? Date.UTC(2026, 11, 29, 16) : Date.UTC(2026, 11, 30, 16)).toISOString()],
    ["You've hit your limit · resets Jan 1 at 4pm (America/Los_Angeles)", "2027-01-02T00:00:00.000Z"],
    // Nothing usable said.
    ["usage limit reached, try again in a few minutes", null],
    ["usage limit reached", null],
    ["You've hit your weekly limit. See line 12:45 of the log", null],
    [`Claude AI usage limit reached|${Math.floor(now.getTime() / 1000) - 7200}`, null],
    ["limit resets 2026-12-01T21:00:00Z", null],
  ])("%s", (text, want) => expect(limitResetFromText(text, now)).toBe(want));

  it("reads a reset that has just gone by as a few minutes from now, not as tomorrow", () => {
    const soon = after(10 * 60_000);
    expect(limitResetFromText("You've hit your limit · resets 12:58pm", now)).toBe(soon);
    expect(limitResetFromText(`Claude AI usage limit reached|${Math.floor(now.getTime() / 1000) - 60}`, now)).toBe(soon);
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

  it("rounds down, so it never names a level that wasn't reached", () => {
    expect(dueAlerts({ ...none, claude: usage(89.6, 10) }, none, levels).map((a) => a.text)).toEqual(["Claude Code has used 89% of its 5-hour limit (alert at 75%)."]);
  });

  it("adds an out-of-usage alert, and nothing for a window that reset", () => {
    const reset = usage(95, null);
    if (reset.fiveHour) reset.fiveHour.reset = true;
    const due = dueAlerts({ ...none, agy: reset }, { ...none, codex: { until: later(1), reason: "You said it hit its limit", manual: true } }, levels);
    expect(due).toHaveLength(1);
    expect(due[0]).toMatchObject({ seat: "codex", period: "out", level: 100, expiresAt: later(1) });
  });
});
