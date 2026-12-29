import { describe, expect, it } from "vitest";
import type { CheckItem, CheckStatus, SeatConfig, SeatId, TaskInfo, UsageResponse } from "../../../shared/types.ts";
import { queuedText } from "../components/bits.tsx";
import { buildTaskFlow } from "../components/flow/buildFlow.ts";
import { subline } from "../components/TaskList.tsx";
import { canDoWithout, heldBack, seatChoices, startingChair, suggestedSeat } from "./seats.ts";

const table = (...on: SeatId[]) => ({ seats: (["claude", "agy", "codex"] as const).map((seat): SeatConfig => ({ seat, role: "", enabled: on.includes(seat), model: "auto", effort: "auto" })) });
const usage = (setup: Partial<Record<SeatId, CheckStatus>> = {}, out: SeatId[] = []) =>
  ({
    seats: { claude: null, agy: null, codex: null },
    out: Object.fromEntries((["claude", "agy", "codex"] as const).map((s) => [s, out.includes(s) ? { until: null, reason: "", manual: true } : null])),
    setup: Object.fromEntries((["claude", "agy", "codex"] as const).map((s) => [s, { status: setup[s] ?? "ok" }])),
    stopAt: 90,
  }) as UsageResponse;

describe("the setup list", () => {
  const list = (claude: CheckStatus, codex: CheckStatus): CheckItem[] =>
    (["git", "gh", "claude", "agy", "codex"] as const).map((id) => ({ id, label: id, optional: id === "gh" || id === "agy", status: { git: "ok", gh: "missing", claude, agy: "missing", codex }[id] as CheckStatus, detail: "" }));
  const optional = (items: CheckItem[]) => items.filter((c) => canDoWithout(c, items)).map((c) => c.id);

  it("calls an AI optional only when you can do without it", () => {
    expect(optional(list("missing", "ok"))).toEqual(["gh", "claude", "agy"]);
    expect(optional(list("ok", "missing"))).toEqual(["gh", "agy", "codex"]);
    expect(optional(list("missing", "missing"))).toEqual(["gh", "agy"]);
    expect(optional(list("signed-out", "missing"))).toEqual(["gh", "agy"]);
    expect(optional(list("ok", "ok"))).toEqual(["gh", "agy"]);
  });
});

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
  it("keeps the one that is picked when it is off, and says so", () => {
    expect(seatChoices(table("claude"), usage(), { current: "codex", role: false }).map((c) => c.text)).toEqual(["Claude Code", "Codex CLI (off)"]);
  });
  it("suggests Claude Code when it can work, else one that can", () => {
    expect(suggestedSeat(all, usage())).toBe("claude");
    expect(suggestedSeat(all, usage({ claude: "missing" }, ["agy"]))).toBe("codex");
    expect(suggestedSeat(table("codex"), usage())).toBe("codex");
    expect(suggestedSeat(table("claude"), usage({}, ["claude"]))).toBe("claude");
    expect(suggestedSeat(all, usage({ claude: "missing", agy: "missing", codex: "signed-out" }))).toBeNull();
  });
});

describe("a queued task whose AI can't start it", () => {
  const task = { id: 1, title: "T", seat: "codex", state: "todo", queued: true, round: 0, dependsOn: [], planId: null, prUrl: null, pushHold: null } as unknown as TaskInfo;
  const everywhere = (held: ReturnType<typeof heldBack>) => [
    subline(task, [], held)?.text,
    queuedText(task, [], held),
    buildTaskFlow({ task, all: [task], maxRounds: 3, checks: [], lastRun: undefined, checkCommand: null, mine: false, autoMerge: false, github: true, vertical: false, held }).nodes.find((n) => n.id === "run")?.data.subtitle,
  ];

  it("says what is in the way instead of promising a start", () => {
    expect(everywhere(heldBack(task, table("claude"), usage()))).toEqual(["Queued. Codex CLI is off", "Codex CLI is off. Turn it on or pick another seat.", "Queued. Codex CLI is off"]);
    expect(heldBack(task, table("codex"), usage({ codex: "signed-out" }))?.text).toBe("Codex CLI isn't signed in. Sign in or pick another seat.");
    expect(heldBack(task, table("codex"), usage({ codex: "missing" }))?.text).toBe("Codex CLI isn't installed. Install it or pick another seat.");
  });

  it("promises it when only its turn is missing", () => {
    expect(heldBack(task, table("codex"), usage())).toBeNull();
    expect(everywhere(null)).toEqual(["Queued. Starts when the seat is free", "Starts as soon as Codex CLI is free.", "Queued. Starts when the seat is free"]);
    expect(heldBack({ ...task, queued: false }, table(), usage())).toBeNull();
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
