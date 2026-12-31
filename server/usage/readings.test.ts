import { describe, expect, it } from "vitest";
import { seatOut } from "./limit-rules.js";
import { agyUsage, claudeUsage, highestUse, toIso } from "./readings.js";

const now = new Date("2026-12-10T04:00:00Z");

describe("Claude Code's usage", () => {
  // The rate_limit_event Claude Code 2.1.341 printed (server/seats/fixtures/claude-add-line.jsonl).
  const info = {
    status: "allowed",
    resetsAt: 1796887200,
    rateLimitType: "five_hour",
    unifiedWindows: { five_hour: { utilization: 0.34, resetsAt: 1796887200, status: "allowed" }, seven_day: { utilization: 0.24, resetsAt: 1797411600, status: "allowed" } },
  };

  it("reads the 5-hour and weekly windows", () => {
    const u = claudeUsage(info, "2026-12-10T03:48:05Z", now);
    expect(u).toMatchObject({ fiveHour: { pct: 34, reset: false }, weekly: { pct: 24, reset: false }, source: "Claude Code's last run" });
    expect(u?.fiveHour?.resetsAt).toBe(toIso(1796887200));
  });

  it("marks a window whose reset time has passed", () => {
    const later = new Date((1796887200 + 60) * 1000);
    expect(claudeUsage(info, "", later)?.fiveHour).toMatchObject({ pct: 34, reset: true });
    expect(highestUse(claudeUsage(info, "", later))).toBe(24);
  });

  it("says when runs go on with paid extra usage", () => {
    const over = { ...info, status: "allowed", isUsingOverage: true, unifiedWindows: { five_hour: { utilization: 1.04, resetsAt: 1796887200, status: "rejected" } } };
    const u = claudeUsage(over, "", now);
    expect(u).toMatchObject({ fiveHour: { pct: 100 }, extra: true });
    expect(seatOut(u, undefined, now)).toBeNull();
    // A limit you or a run reported still counts, and so does a full window without extra usage.
    expect(seatOut(u, { until: "2026-12-10T05:00:00.000Z", reason: "You said so", manual: true }, now)).not.toBeNull();
    for (const no of [{ ...over, status: "rejected" }, { ...over, isUsingOverage: false }]) expect(seatOut(claudeUsage(no, "", now), undefined, now)).toMatchObject({ reason: "5-hour usage at 100%" });
  });

  it("counts a window that says no to a run as full, also with no percentage in the line", () => {
    const no = { status: "rejected", rateLimitType: "five_hour", resetsAt: 1796887200 };
    expect(claudeUsage(no, "", now)).toMatchObject({ fiveHour: { pct: 100, resetsAt: toIso(1796887200) }, weekly: null });
    // One model's own limit isn't the plan's.
    expect(claudeUsage({ ...no, rateLimitType: "seven_day_opus" }, "", now)).toBeNull();
  });

  it("gives nothing for a line without windows", () => {
    expect(claudeUsage({ status: "allowed" }, "", now)).toBeNull();
    expect(claudeUsage("nope", "", now)).toBeNull();
  });
});

describe("the Antigravity CLI's usage", () => {
  it("finds weekly and 5-hour buckets anywhere and shows the fullest of each", () => {
    const out = JSON.stringify({
      status: "SUCCESS",
      model_groups: [
        { name: "Gemini Pro", buckets: [{ window: "weekly", remaining_fraction: 0.8, reset_time: "2026-12-14T00:00:00Z" }, { window: "5h", remaining_fraction: 0.5, reset_time: "2026-12-10T06:00:00Z" }] },
        { name: "Gemini Flash", buckets: [{ window: "weekly", remaining_fraction: 0.4 }, { window: "5h", remaining_fraction: 0.9 }] },
      ],
    });
    const u = agyUsage(out, "2026-12-10T04:00:00Z", now);
    expect(u?.weekly).toMatchObject({ pct: 60, reset: false });
    expect(u?.fiveHour).toMatchObject({ pct: 50, resetsAt: "2026-12-10T06:00:00.000Z" });
    expect(highestUse(u)).toBe(60);
  });

  it("also reads the window from the key that holds it", () => {
    const out = JSON.stringify({ groups: { pro: { weekly: { remaining_fraction: 0.25 }, five_hour: { remaining_fraction: 1 } } } });
    expect(agyUsage(out, "", now)).toMatchObject({ weekly: { pct: 75 }, fiveHour: { pct: 0 } });
  });

  it("lists the models the account has, from agy's own words for each group", () => {
    const free = JSON.stringify({
      groups: [{ description: "Models within this group: Gemini 4 Hydrogen", weekly: { remaining_fraction: 0.9 }, five_hour: { remaining_fraction: 1 } }],
    });
    expect(agyUsage(free, "", now)?.models).toEqual(["gemini-4-hydrogen"]);
    const pro = JSON.stringify({
      groups: [
        { description: "Models within this group: Gemini 4 Hydrogen", weekly: { remaining_fraction: 0.9 } },
        { models: ["Gemini 4 Carbon", "gemini-4-neon"], weekly: { remaining_fraction: 0.5 } },
      ],
    });
    expect(agyUsage(pro, "", now)?.models).toEqual(["gemini-4-hydrogen", "gemini-4-carbon", "gemini-4-neon"]);
    // A group name isn't a model list: with no models named, nothing is known.
    expect(agyUsage(JSON.stringify({ groups: { pro: { name: "Gemini 4 Neon", weekly: { remaining_fraction: 0.5 } } } }), "", now)?.models).toBeUndefined();
  });

  it("counts only the groups with a model Roundtable uses, when the groups name theirs", () => {
    const week = (remaining_fraction: number) => ({ window: "weekly", remaining_fraction, reset_time: "2027-01-02T00:00:00Z" });
    const gemini = { name: "Gemini models", description: "Models within this group: Gemini 4 Hydrogen, Gemini 4 Carbon", buckets: [week(0.9)] };
    const other = { name: "Claude and GPT models", description: "Models within this group: Claude Sonnet, GPT-OSS", buckets: [week(0)] };
    expect(agyUsage(JSON.stringify({ groups: [gemini, other] }), "", now)?.weekly?.pct).toBe(10);
    expect(agyUsage(JSON.stringify({ groups: [gemini, { ...gemini, buckets: [week(0.2)] }, other] }), "", now)?.weekly?.pct).toBe(80);
    // Models in a list, and a group that names none, count as before.
    expect(agyUsage(JSON.stringify({ groups: [{ models: ["gemini-4-neon"], quota: { weekly: { remaining_fraction: 0.7 } } }, { models: ["claude-sonnet"], quota: { weekly: { remaining_fraction: 0 } } }] }), "", now)?.weekly?.pct).toBe(30);
    expect(agyUsage(JSON.stringify({ groups: [gemini, { name: "Shared", buckets: [week(0)] }] }), "", now)?.weekly?.pct).toBe(100);
    expect(agyUsage(JSON.stringify({ groups: [{ ...gemini, description: "" }, { ...other, description: "" }] }), "", now)?.weekly?.pct).toBe(100);
  });

  it("counts a window with a reset time and no number as used up, when the others have one", () => {
    const week = { window: "weekly", remaining_fraction: 0.4, reset_time: "2026-12-14T00:00:00Z" };
    const five = { window: "5h", reset_time: "2026-12-10T06:00:00Z" };
    const read = (...buckets: object[]) => agyUsage(JSON.stringify({ groups: [{ name: "Gemini", reset_time: "2026-12-10T06:00:00Z", buckets }] }), "", now);
    expect(read(week, five)).toMatchObject({ weekly: { pct: 60 }, fiveHour: { pct: 100, resetsAt: "2026-12-10T06:00:00.000Z" } });
    for (const other of [{ remaining_fraction: null }, { used_requests: 3 }, { unlimited: true }]) expect(read(week, { ...five, ...other })?.fiveHour).toBeNull();
    expect(read(five)).toBeNull();
  });

  it("gives nothing for text it can't read", () => {
    expect(agyUsage("not json", "", now)).toBeNull();
    expect(agyUsage(JSON.stringify({ status: "SUCCESS" }), "", now)).toBeNull();
  });
});
