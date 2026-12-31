import { describe, expect, it } from "vitest";
import { openDb } from "./index.js";
import { activeAlerts, addAlert, settleAlerts } from "./limits.js";

const alert = (periodKey: string, level = 75) => ({
  seat: "claude" as const,
  period: "seven_day" as const,
  periodKey,
  level,
  text: `Claude Code has used 77% of its weekly limit (alert at ${level}%).`,
  expiresAt: periodKey === "unknown" ? null : periodKey,
});

describe("usage alerts", () => {
  it("fires once per window even when readings give the reset a few minutes apart", () => {
    const db = openDb(":memory:");
    expect(addAlert(db, alert("2026-12-17T08:40:00.000Z"))).not.toBeNull();
    // The same window read a minute later, its reset worked out from a later "now".
    expect(addAlert(db, alert("2026-12-17T08:41:07.000Z"))).toBeNull();
    // A higher level in that window still fires.
    expect(addAlert(db, alert("2026-12-17T08:41:07.000Z", 90))).not.toBeNull();
    // The next window fires again.
    expect(addAlert(db, alert("2026-12-24T08:40:00.000Z"))).not.toBeNull();
    db.close();
  });

  it("replaces the lower level, also when the reset time reads a little differently", () => {
    const db = openDb(":memory:");
    addAlert(db, alert("2026-12-17T08:40:00.000Z"));
    addAlert(db, alert("2026-12-17T08:40:07.000Z", 90));
    expect(activeAlerts(db, new Date("2026-12-14T00:00:00Z")).map((a) => a.level)).toEqual([90]);
    db.close();
  });

  it("fires once for a window with no reset time, until its number drops", () => {
    const db = openDb(":memory:");
    // One that an earlier version saved under its day.
    db.prepare("INSERT INTO alerts_sent (seat, period, period_key, level, text) VALUES ('claude', 'seven_day', 'read-2026-12-13', 75, 'x')").run();
    expect(addAlert(db, alert("unknown"))).toBeNull();
    const now = new Date("2026-12-14T00:00:00Z");
    expect(settleAlerts(db, "claude", "seven_day", 80, now)).toBe(false);
    expect(activeAlerts(db, now)).toHaveLength(1);
    expect(settleAlerts(db, "claude", "seven_day", 1, now)).toBe(true);
    expect(activeAlerts(db, now)).toEqual([]);
    expect(addAlert(db, alert("unknown"))).not.toBeNull();
    db.close();
  });

  it("takes an alert away when the number drops, and doesn't fire it again in that window", () => {
    const db = openDb(":memory:");
    const now = new Date("2026-12-14T00:00:00Z");
    addAlert(db, alert("2026-12-17T08:40:00.000Z"));
    expect(settleAlerts(db, "claude", "seven_day", 30, now)).toBe(true);
    expect(settleAlerts(db, "claude", "seven_day", 30, now)).toBe(false);
    expect(activeAlerts(db, now)).toEqual([]);
    expect(addAlert(db, alert("2026-12-17T08:40:00.000Z"))).toBeNull();
    db.close();
  });
});
