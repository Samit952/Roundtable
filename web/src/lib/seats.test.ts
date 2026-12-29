import { describe, expect, it } from "vitest";
import type { CheckStatus, SeatConfig, SeatId, UsageResponse } from "../../../shared/types.ts";
import { seatChoices, startingChair, suggestedSeat } from "./seats.ts";

const table = (...on: SeatId[]) => ({ seats: (["claude", "agy", "codex"] as const).map((seat): SeatConfig => ({ seat, role: "", enabled: on.includes(seat), model: "auto", effort: "auto" })) });
const usage = (setup: Partial<Record<SeatId, CheckStatus>> = {}, out: SeatId[] = []) =>
  ({
    seats: { claude: null, agy: null, codex: null },
    out: Object.fromEntries((["claude", "agy", "codex"] as const).map((s) => [s, out.includes(s) ? { until: null, reason: "", manual: true } : null])),
    setup: Object.fromEntries((["claude", "agy", "codex"] as const).map((s) => [s, { status: setup[s] ?? "ok" }])),
    stopAt: 90,
  }) as UsageResponse;

describe("the AIs a list offers", () => {
  const all = table("claude", "agy", "codex");
  it("leaves out the ones that aren't installed, except the one that is picked", () => {
    const u = usage({ claude: "missing", agy: "signed-out" });
    expect(seatChoices(all, u).map((c) => c.text)).toEqual(["Antigravity CLI (not signed in)", "Codex CLI"]);
    expect(seatChoices(all, u, { current: "claude" }).map((c) => c.text)).toEqual(["Claude Code (not installed)", "Antigravity CLI (not signed in)", "Codex CLI"]);
  });
  it("has the ones that are off only where they can be turned on", () => {
    expect(seatChoices(table("codex"), usage()).map((c) => c.seat)).toEqual(["codex"]);
    expect(seatChoices(table("codex"), usage(), { off: true }).map((c) => c.text)).toEqual(["Claude Code (off, turn on)", "Antigravity CLI (off, turn on)", "Codex CLI"]);
  });
  it("suggests Claude Code when it can work, else one that can", () => {
    expect(suggestedSeat(all, usage())).toBe("claude");
    expect(suggestedSeat(all, usage({ claude: "missing" }, ["agy"]))).toBe("codex");
    expect(suggestedSeat(table("codex"), usage())).toBe("codex");
    expect(suggestedSeat(table("claude"), usage({}, ["claude"]))).toBe("claude");
    expect(suggestedSeat(all, usage({ claude: "missing", agy: "missing", codex: "signed-out" }))).toBeNull();
  });
});

describe("startingChair", () => {
  const on = () => true;
  const pick = (claude: CheckStatus, codex: CheckStatus, chosen = false) => startingChair("claude", chosen, (id) => (id === "claude" ? claude : codex), on);
  it("goes with an AI that is installed and signed in", () => {
    expect(pick("ok", "ok")).toBe("claude");
    expect(pick("unknown", "ok")).toBe("claude");
    expect(pick("missing", "signed-out")).toBe("codex");
    expect(pick("signed-out", "ok")).toBe("codex");
    expect(pick("signed-out", "missing")).toBe("claude");
    expect(startingChair("claude", false, () => "ok", (id) => id === "codex")).toBe("codex");
  });
  it("keeps the one you picked yourself, unless it can't be the Chair", () => {
    expect(pick("signed-out", "ok", true)).toBe("claude");
    expect(pick("missing", "ok", true)).toBe("codex");
  });
});
