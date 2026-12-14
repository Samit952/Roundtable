import { describe, expect, it } from "vitest";
import { openDb } from "./index.js";
import { addAlert } from "./limits.js";

const alert = (periodKey: string, level = 75) => ({
  seat: "claude" as const,
  period: "seven_day",
  periodKey,
  level,
  text: `Claude Code has used 77% of its weekly limit (alert at ${level}%).`,
  expiresAt: periodKey,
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

  it("keeps windows with no reset time apart by the day they were read", () => {
    const db = openDb(":memory:");
    expect(addAlert(db, alert("read-2026-12-14"))).not.toBeNull();
    expect(addAlert(db, alert("read-2026-12-14"))).toBeNull();
    expect(addAlert(db, alert("read-2026-12-15"))).not.toBeNull();
    db.close();
  });
});
