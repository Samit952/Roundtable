import { describe, expect, it } from "vitest";
import type { SeatId } from "../../shared/types.js";
import {
  candidates,
  checkEffortFor,
  choose,
  escalate,
  estimatePass,
  modelRefused,
  pickForRun,
  priorPass,
  route,
  routePlan,
  runCost,
  seatOptions,
  type OutcomeCount,
  type RouteContext,
} from "./router.js";

const ALL: SeatId[] = ["claude", "agy", "codex"];
const auto = ALL.map((seat) => ({ seat, model: "auto", effort: "auto" }));

function ctx(extra: Partial<RouteContext> = {}): RouteContext {
  return { seats: ALL, settings: auto, mode: "balanced", ...extra };
}

/** n outcomes for one slot, `pass` of them passed. */
function history(seat: SeatId, model: string, effort: "low" | "medium" | "high", kind: OutcomeCount["kind"], difficulty: OutcomeCount["difficulty"], passed: number, failed: number): OutcomeCount {
  return { seat, model, effort, kind, difficulty, passed, failed };
}

describe("the prior", () => {
  it("rises with a stronger model and more effort, and falls with difficulty", () => {
    const task = { kind: "feature", difficulty: "medium" } as const;
    expect(priorPass("claude", "sonnet", "medium", task)).toBeGreaterThan(priorPass("claude", "haiku", "medium", task));
    expect(priorPass("claude", "haiku", "high", task)).toBeGreaterThan(priorPass("claude", "haiku", "low", task));
    expect(priorPass("codex", "gpt-6.2-sol", "medium", { kind: "feature", difficulty: "hard" })).toBeLessThan(priorPass("codex", "gpt-6.2-sol", "medium", task));
    expect(priorPass("claude", "fable", "max", { kind: "feature", difficulty: "easy" })).toBeLessThanOrEqual(0.97);
  });

  it("treats the same tier the same on every seat, apart from a small fit per kind", () => {
    const feature = { kind: "feature", difficulty: "medium" } as const;
    expect(priorPass("claude", "sonnet", "medium", feature)).toBeCloseTo(priorPass("codex", "gpt-6.2-sol", "medium", feature), 10);
    expect(priorPass("claude", "sonnet", "medium", feature)).toBeCloseTo(priorPass("agy", "gemini-4-carbon", "medium", feature), 10);
    const research = { kind: "research", difficulty: "medium" } as const;
    const gap = priorPass("agy", "gemini-4-carbon", "medium", research) - priorPass("claude", "sonnet", "medium", research);
    expect(gap).toBeGreaterThan(0);
    expect(gap).toBeLessThan(0.08);
  });
});

describe("learning from outcomes", () => {
  const task = { kind: "bugfix", difficulty: "medium" } as const;

  it("starts at the prior and moves toward what really happened", () => {
    const prior = priorPass("codex", "gpt-6-luna", "low", task);
    expect(estimatePass("codex", "gpt-6-luna", "low", task, []).pass).toBe(prior);
    const bad = estimatePass("codex", "gpt-6-luna", "low", task, [history("codex", "gpt-6-luna", "low", "bugfix", "medium", 0, 12)]);
    expect(bad.pass).toBeLessThan(prior / 2);
    expect(bad.runs).toBe(12);
    const good = estimatePass("codex", "gpt-6-luna", "low", task, [history("codex", "gpt-6-luna", "low", "bugfix", "medium", 12, 0)]);
    expect(good.pass).toBeGreaterThan(0.85);
  });

  it("counts each run once, so two runs move it only a little", () => {
    const prior = priorPass("claude", "haiku", "low", task);
    const two = estimatePass("claude", "haiku", "low", task, [history("claude", "haiku", "low", "bugfix", "medium", 0, 2)]).pass;
    expect(two).toBeLessThan(prior);
    expect(two).toBeGreaterThan(prior * 0.4);
  });

  it("lets a seat's record on other work nudge a slot with no runs of its own", () => {
    const fails = [history("agy", "gemini-4-carbon", "medium", "docs", "easy", 0, 20)];
    expect(estimatePass("agy", "gemini-4-carbon", "low", task, fails).pass).toBeLessThan(priorPass("agy", "gemini-4-carbon", "low", task));
    // Other seats don't move.
    expect(estimatePass("codex", "gpt-6.2-sol", "low", task, fails).pass).toBe(priorPass("codex", "gpt-6.2-sol", "low", task));
  });

  it("stops picking a slot that keeps failing", () => {
    const shape = { kind: "feature", difficulty: "medium" } as const;
    const first = route(shape, ctx())!;
    const failing = [history(first.seat, first.model as string, first.effort as "low", "feature", "medium", 0, 15)];
    const after = route(shape, ctx({ outcomes: failing }))!;
    expect(`${after.seat}/${after.model}/${after.effort}`).not.toBe(`${first.seat}/${first.model}/${first.effort}`);
    // Picked again with that history, the failing slot says where its estimate came from.
    const again = route(shape, ctx({ outcomes: failing }), { seat: first.seat, model: first.model, effort: first.effort })!;
    expect(again.why).toMatch(/from 15 past runs like it/);
  });
});

describe("cost", () => {
  it("grows with effort, a fuller meter and a longer queue", () => {
    expect(runCost("claude", "sonnet", "high")).toBeGreaterThan(runCost("claude", "sonnet", "low"));
    expect(runCost("claude", "sonnet", "medium", 80)).toBeGreaterThan(runCost("claude", "sonnet", "medium", 10));
    expect(runCost("claude", "sonnet", "medium", 0, 2)).toBeGreaterThan(runCost("claude", "sonnet", "medium", 0, 0));
    expect(runCost("claude", "haiku", "medium")).toBe(1);
  });
});

describe("routing", () => {
  it("gives an easy task a light model, and a hard one a stronger model", () => {
    const easy = route({ kind: "docs", difficulty: "easy" }, ctx())!;
    expect(easy.effort).toBe("low");
    expect(["haiku", "gpt-6-luna", "gemini-4-hydrogen"]).toContain(easy.model);
    const hard = route({ kind: "feature", difficulty: "hard" }, ctx())!;
    expect(["opus", "gpt-6.3-astra", "gemini-4-neon", "fable"]).toContain(hard.model);
    expect(hard.pass).toBeGreaterThanOrEqual(0.75);
  });

  it("Best quality spends more than Save usage", () => {
    const task = { kind: "feature", difficulty: "medium" } as const;
    const save = route(task, ctx({ mode: "save" }))!;
    const quality = route(task, ctx({ mode: "quality" }))!;
    expect(quality.pass).toBeGreaterThan(save.pass);
    expect(quality.cost).toBeGreaterThan(save.cost);
  });

  it("doesn't favor the Chair's seat: its suggestion wins only a near tie", () => {
    const task = { kind: "feature", difficulty: "medium" } as const;
    const free = route(task, ctx())!;
    const other = ALL.find((s) => s !== free.seat) as SeatId;
    // The suggestion is much dearer here, so the cheaper pick stands.
    const withHint = route(task, ctx({ usagePct: { [other]: 70 } }), { hint: other })!;
    expect(withHint.seat).toBe(free.seat);
    // On an exact tie (same tier and price), the suggestion wins.
    const tie = route({ kind: "other", difficulty: "easy" }, ctx({ seats: ["agy", "codex"] }), { hint: "codex" })!;
    expect(tie.seat).toBe("codex");
  });

  it("steers away from a seat that is nearly out of usage", () => {
    const task = { kind: "other", difficulty: "easy" } as const;
    const pick = route(task, ctx({ usagePct: { claude: 95, agy: 95 } }))!;
    expect(pick.seat).toBe("codex");
  });

  it("keeps to one seat when asked, and honors a pinned model and effort", () => {
    const task = { kind: "feature", difficulty: "medium" } as const;
    expect(route(task, ctx(), { seat: "claude" })?.seat).toBe("claude");
    const pinned = route(task, ctx(), { seat: "claude", model: "opus", effort: "high" })!;
    expect(pinned).toMatchObject({ seat: "claude", model: "opus", effort: "high" });
  });

  it("follows a seat's own setting: a fixed model, or the CLI's default", () => {
    const settings = [
      { seat: "claude" as const, model: "sonnet", effort: "auto" },
      { seat: "codex" as const, model: "default", effort: "default" },
    ];
    const claude = seatOptions("claude", settings[0]);
    expect(new Set(claude.map((o) => o.model))).toEqual(new Set(["sonnet"]));
    expect(claude.map((o) => o.effort)).toEqual(["low", "medium", "high"]);
    expect(seatOptions("codex", settings[1])).toEqual([{ model: null, effort: null, autoModel: false, autoEffort: false }]);
    // agy carbon has no extra high: a fixed xhigh falls back to the nearest level it takes.
    expect(seatOptions("agy", { model: "gemini-4-carbon", effort: "xhigh" })[0]?.effort).toBe("high");
  });

  it("never picks extra high or max by itself", () => {
    const list = candidates({ kind: "feature", difficulty: "hard" }, ctx());
    expect(list.some((c) => c.effort === "xhigh" || c.effort === "max")).toBe(false);
  });

  it("falls back to the likeliest to pass when nothing reaches the bar", () => {
    const list = candidates({ kind: "feature", difficulty: "hard" }, ctx({ seats: ["claude"], settings: [{ seat: "claude", model: "haiku", effort: "low" }] }));
    const chosen = choose(list, "quality")!;
    expect(chosen.metFloor).toBe(false);
    expect(route({ kind: "feature", difficulty: "hard" }, ctx({ seats: ["claude"], settings: [{ seat: "claude", model: "haiku", effort: "low" }], mode: "quality" }))?.why).toMatch(/nothing reaches/);
  });

  it("spreads independent tasks of a plan over the seats, but not tasks that wait for each other", () => {
    const easy = { kind: "other", difficulty: "easy" } as const;
    const spread = routePlan(
      [
        { ...easy, key: "a" },
        { ...easy, key: "b" },
        { ...easy, key: "c" },
      ],
      ctx(),
    );
    expect(new Set(spread.map((r) => r?.seat)).size).toBe(3);
    const chain = routePlan(
      [
        { ...easy, key: "a", seat: "claude" as const },
        { ...easy, key: "b", seat: "claude" as const, depends_on: ["a"] },
        { ...easy, key: "c", seat: "claude" as const, depends_on: ["b"] },
      ],
      ctx(),
    );
    expect(chain.map((r) => r?.seat)).toEqual(["claude", "claude", "claude"]);
  });
});

describe("at run time", () => {
  const task = { kind: "feature" as const, difficulty: "medium" as const, model: null, effort: null };

  it("asks the router on the task's seat when the seat is on Auto", () => {
    const pick = pickForRun("codex", task, ctx(), null);
    expect(pick.model).toMatch(/^gpt-/);
    expect(pick.why).toMatch(/Codex CLI/);
  });

  it("uses a pin or the seat's setting as is", () => {
    expect(pickForRun("claude", { ...task, model: "opus", effort: "high" }, ctx(), null)).toMatchObject({ model: "opus", effort: "high", why: expect.stringMatching(/set on this task/) });
    const fixed = ctx({ settings: [{ seat: "claude", model: "sonnet", effort: "medium" }] });
    expect(pickForRun("claude", task, fixed, null)).toMatchObject({ model: "sonnet", effort: "medium", why: expect.stringMatching(/seat's setting/) });
  });

  it("leaves out a model you chose once the CLI has refused it, and says what to do", () => {
    const refused = { claude: new Set(["opus"]) };
    expect(pickForRun("claude", { ...task, model: "opus" }, ctx({ refused }), null)).toEqual({
      model: null,
      effort: null,
      why: "Claude Code on its own default model, because it refused Opus, the model you set on this task. Pick another one there, or restart Roundtable to try it again.",
    });
    const fixed = ctx({ refused, settings: [{ seat: "claude", model: "opus", effort: "high" }] });
    expect(pickForRun("claude", task, fixed, null)).toMatchObject({ model: null, why: expect.stringContaining("Pick another one in Models and usage") as string });
    expect(pickForRun("claude", { ...task, model: "sonnet" }, fixed, null).model).toBe("sonnet");
  });

  it("steps up after a failed check: effort first, then a stronger model", () => {
    expect(pickForRun("claude", task, ctx(), { model: "haiku", effort: "low" })).toMatchObject({ model: "haiku", effort: "medium" });
    expect(escalate("claude", { model: "haiku", effort: "xhigh" }, { autoModel: true, autoEffort: true })).toMatchObject({ model: "sonnet", effort: "medium" });
    // A pinned model only gets more effort; a pinned effort only a stronger model.
    expect(escalate("claude", { model: "haiku", effort: "xhigh" }, { autoModel: false, autoEffort: true })).toBeNull();
    expect(escalate("codex", { model: "gpt-6-luna", effort: "low" }, { autoModel: true, autoEffort: false })).toMatchObject({ model: "gpt-6.1-terra", effort: "low" });
    expect(escalate("claude", { model: "fable", effort: "xhigh" }, { autoModel: true, autoEffort: true })).toBeNull();
  });

  it("starts the next round with the model or effort you chose since, not the old one raised", () => {
    const ran = { model: "sonnet", effort: "low" as const };
    expect(pickForRun("claude", { ...task, model: "opus" }, ctx(), ran)).toMatchObject({ model: "opus", why: expect.not.stringContaining("Sonnet") });
    const setting = ctx({ settings: [{ seat: "claude", model: "opus", effort: "auto" }] });
    expect(pickForRun("claude", task, setting, ran).model).toBe("opus");
    // The model you chose already ran: it is raised as usual.
    expect(pickForRun("claude", { ...task, model: "sonnet" }, ctx(), ran)).toMatchObject({ model: "sonnet", effort: "medium" });
    // An effort you chose holds for the stronger model.
    expect(pickForRun("claude", { ...task, effort: "xhigh" }, ctx(), ran)).toMatchObject({ model: "opus", effort: "xhigh" });
    expect(pickForRun("agy", { ...task, effort: "xhigh" }, ctx(), { model: "gemini-4-hydrogen", effort: "xhigh" })).toMatchObject({ model: "gemini-4-carbon", effort: "high" });
  });

  it("stays at the top once nothing is left to raise", () => {
    expect(pickForRun("claude", { ...task, model: "opus" }, ctx(), { model: "opus", effort: "xhigh" })).toMatchObject({ model: "opus", effort: "xhigh", why: expect.stringMatching(/nothing stronger/) });
    expect(pickForRun("claude", task, ctx(), { model: "fable", effort: "xhigh" })).toMatchObject({ model: "fable", effort: "xhigh" });
    expect(pickForRun("claude", { ...task, effort: "high" }, ctx(), { model: "fable", effort: "high" })).toMatchObject({ model: "fable", effort: "high" });
    const free = ctx({ models: { agy: ["gemini-4-hydrogen"] } });
    expect(pickForRun("agy", task, free, { model: "gemini-4-hydrogen", effort: "xhigh" })).toMatchObject({ model: "gemini-4-hydrogen", effort: "xhigh" });
  });

  it("picks only the models the account has, and never steps up to one it doesn't", () => {
    const free = ctx({ models: { agy: ["gemini-4-hydrogen"] } });
    const hard = { kind: "feature" as const, difficulty: "hard" as const, model: null, effort: null };
    expect(candidates(hard, free, ["agy"]).every((c) => c.model === "gemini-4-hydrogen")).toBe(true);
    expect(pickForRun("agy", hard, free, null).model).toBe("gemini-4-hydrogen");
    expect(seatOptions("agy", { model: "auto", effort: "auto" }, {}, ["gemini-4-hydrogen"]).map((o) => o.model)).toEqual(["gemini-4-hydrogen", "gemini-4-hydrogen", "gemini-4-hydrogen"]);
    // Past extra high there is nothing to step up to on a free plan.
    expect(escalate("agy", { model: "gemini-4-hydrogen", effort: "xhigh" }, { autoModel: true, autoEffort: true }, ["gemini-4-hydrogen"])).toBeNull();
    expect(escalate("agy", { model: "gemini-4-hydrogen", effort: "xhigh" }, { autoModel: true, autoEffort: true })).toMatchObject({ model: "gemini-4-carbon" });
    // A model you set yourself is used as is; an unknown list keeps every model in.
    expect(pickForRun("agy", { ...hard, model: "gemini-4-neon" }, free, null).model).toBe("gemini-4-neon");
    expect(seatOptions("agy", { model: "auto", effort: "medium" }, {}, []).map((o) => o.model)).toEqual(["gemini-4-hydrogen", "gemini-4-carbon", "gemini-4-neon"]);
  });

  it("checks hard tasks with more effort unless the table says otherwise", () => {
    expect(checkEffortFor("hard", null)).toBe("high");
    expect(checkEffortFor("easy", null)).toBeNull();
    expect(checkEffortFor("hard", "low")).toBe("low");
  });

  it("spots a CLI refusing a model or effort", () => {
    expect(modelRefused("Error: model 'gpt-9' not found")).toBe(true);
    expect(modelRefused("error: invalid reasoning effort 'max'")).toBe(true);
    expect(modelRefused("Unknown model: gemini-4-carbon-xhigh")).toBe(true);
    // An older CLI without the flag.
    for (const said of ["unknown flag: --effort", "error: unknown option '--effort'", "flag provided but not defined: -effort", "error: unexpected argument '--effort' found"]) expect(modelRefused(said), said).toBe(true);
    expect(modelRefused("You've hit your usage limit.")).toBe(false);
    expect(modelRefused("TypeError: cannot read properties of undefined")).toBe(false);
    expect(modelRefused(null)).toBe(false);
  });

  it.each([
    "The 'gpt-6.1-terra' model requires a newer version of Codex. Please upgrade to the latest app or CLI and try again.",
    '"gemini-4-carbon-medium" is not recognized as a known model',
    "Model opus-typo is not a recognized model id",
    "Claude Opus is not available with the Claude Pro plan. If you have updated your subscription plan recently, run /logout and /login",
    "There's an issue with the selected model (opus-typo). It may not exist or you may not have access to it.",
    "The model `gpt-6.3-astra` does not exist or you do not have access to it.",
  ])("knows this refusal: %s", (said) => expect(modelRefused(said)).toBe(true));

  it.each([
    "'jest' is not recognized as an internal or external command, operable program or batch file.",
    "error: this package requires a newer version of Node.js",
    "The data model changed. Prisma requires a newer version of the client",
    "Error: port 5173 is not available with this config",
    "Opus codec is not available in this ffmpeg build",
    "Not logged in · Please run /login",
    "API Error: 529 overloaded",
  ])("doesn't take this for one: %s", (said) => expect(modelRefused(said)).toBe(false));
});
