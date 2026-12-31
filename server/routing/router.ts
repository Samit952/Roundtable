// The router: picks a seat, model and effort for a task, in code, so the Chair
// can't favor itself or any seat (A8 "routing"). Pure functions, tested directly.
//
// For every allowed (seat, model, effort) it estimates two numbers:
// - pass: the chance one run passes the check. It starts from a prior (how
//   strong the model and effort are against how hard the task is, plus a small
//   fit for the kind of work) and moves toward what really happened at this
//   computer, more as more runs come in (see estimatePass).
// - cost: rough usage per run against the seat's own plan (models.ts), more when
//   the seat's meter is high or it already has work queued, so work spreads out
//   and seats keep running in parallel.
// Then it takes the cheapest expected cost per success (cost / pass) among the
// picks whose pass is at or above the table's quality floor. If none reach it,
// it takes the one most likely to pass.
import {
  effortSent,
  QUALITY_FLOOR,
  SEAT_MODELS,
  findModel,
  isEffort,
  nextEffort,
  strongerModel,
  type Difficulty,
  type Effort,
  type ModelInfo,
  type RoutingMode,
  type TaskKind,
  type Tier,
} from "../../shared/models.js";
import { SEAT_INFO, type RouteInfo, type SeatConfig, type SeatId } from "../../shared/types.js";

/** Pass and fail counts for one (seat, model, effort, kind, difficulty), from run_outcomes. */
export type OutcomeCount = {
  seat: SeatId;
  model: string | null;
  effort: Effort | null;
  kind: TaskKind | null;
  difficulty: Difficulty | null;
  passed: number;
  failed: number;
};

export type RouteContext = {
  /** Seats the work may go to: turned on, with room left (assignableSeats). */
  seats: readonly SeatId[];
  /** Each seat's model and effort setting ("auto", "default" or a value). */
  settings: readonly Pick<SeatConfig, "seat" | "model" | "effort">[];
  mode: RoutingMode;
  /** How full each seat is, 0 to 100: the higher of its 5-hour and weekly meters. */
  usagePct?: Partial<Record<SeatId, number>>;
  /** Tasks already waiting on or running at each seat. */
  load?: Partial<Record<SeatId, number>>;
  outcomes?: readonly OutcomeCount[];
  /** The models each seat's account can use, where known (usableModels). Auto picks stay inside these. */
  models?: Partial<Record<SeatId, readonly string[]>>;
  /** The models each seat's CLI refused since Roundtable started. One you chose is left out too, until you change it. */
  refused?: Partial<Record<SeatId, ReadonlySet<string>>>;
};

export type TaskShape = { kind: TaskKind; difficulty: Difficulty };

/** One candidate the router weighed. model/effort null = the CLI's own default (no flag). */
export type Candidate = { seat: SeatId; model: string | null; effort: Effort | null; pass: number; cost: number; perSuccess: number };

// ---- the prior ----

const TIER_SCORE: Record<Tier, number> = { light: 0, standard: 1, heavy: 2 };
const EFFORT_BONUS: Record<Effort, number> = { low: -0.5, medium: 0, high: 0.35, xhigh: 0.6, max: 0.75 };
const DIFFICULTY_SCORE: Record<Difficulty, number> = { easy: 0, medium: 1, hard: 2 };
/** How much more usage a run takes at each effort (thinking tokens), medium = 1. */
export const EFFORT_COST: Record<Effort, number> = { low: 0.7, medium: 1, high: 1.4, xhigh: 1.9, max: 2.6 };

/**
 * A small nudge per seat and kind of work, in logit units (about ±5 points of
 * pass chance). Real outcomes outweigh it after a few runs. Kept small on
 * purpose: the point is not to favor any seat without evidence.
 */
const KIND_FIT: Partial<Record<SeatId, Partial<Record<TaskKind, number>>>> = {
  agy: { research: 0.3, docs: 0.2, media: 0.3 },
  codex: { tests: 0.2, bugfix: 0.2 },
  claude: { ui: 0.2, refactor: 0.2 },
};

const BASE = 1.73; // an equal match (capability = difficulty) passes about 85% of the time
const SLOPE = 1.1;
const PRIOR_CAP = 0.97;
/** How many runs the prior is worth when real outcomes come in. */
export const PRIOR_WEIGHT = 4;

function sigmoid(x: number): number {
  return 1 / (1 + Math.exp(-x));
}

/** A model the catalog doesn't know (typed in), or the CLI default: treat it as the seat's standard model. */
function standardOf(seat: SeatId): ModelInfo {
  const list = SEAT_MODELS[seat].models;
  return list.find((m) => m.tier === "standard") ?? list[Math.floor(list.length / 2)]!;
}

function infoFor(seat: SeatId, model: string | null): ModelInfo {
  return findModel(seat, model) ?? standardOf(seat);
}

/** The starting guess at the chance one run passes, before any outcomes. */
export function priorPass(seat: SeatId, model: string | null, effort: Effort | null, task: TaskShape): number {
  const m = infoFor(seat, model);
  const e = effort ?? m.defaultEffort;
  const capability = TIER_SCORE[m.tier] + EFFORT_BONUS[e];
  const fit = KIND_FIT[seat]?.[task.kind] ?? 0;
  return Math.min(PRIOR_CAP, sigmoid(BASE + SLOPE * (capability - DIFFICULTY_SCORE[task.difficulty]) + fit));
}

// ---- learning ----

/**
 * How much a past run counts toward a slot, by how close it is: the exact slot
 * (seat, model, effort, kind, difficulty) counts in full; the same model and
 * effort on other work counts less; the seat's other models count a little.
 * Each run counts once, at its closest level.
 */
const CLOSENESS = [
  { weight: 1, match: (o: OutcomeCount, q: Slot) => o.kind === q.kind && o.difficulty === q.difficulty },
  { weight: 0.75, match: (o: OutcomeCount, q: Slot) => o.kind === q.kind },
  { weight: 0.5, match: () => true },
] as const;
/** Same seat and model, another effort. */
const OTHER_EFFORT = 0.25;
/** Same seat, another model. */
const OTHER_MODEL = 0.1;

type Slot = { seat: SeatId; model: string | null; effort: Effort | null; kind: TaskKind; difficulty: Difficulty };

function closeness(o: OutcomeCount, q: Slot): number {
  if (o.seat !== q.seat) return 0;
  if (o.model !== q.model) return OTHER_MODEL;
  if (o.effort !== q.effort) return OTHER_EFFORT;
  for (const level of CLOSENESS) if (level.match(o, q)) return level.weight;
  return 0;
}

/**
 * The pass chance after real outcomes: the prior counts as PRIOR_WEIGHT runs,
 * and each past run on this seat adds its pass or fail, weighted by how close
 * it is to this slot. A slot with many runs of its own goes by them; a slot
 * with none moves a little with how its seat and model do elsewhere.
 * `runs` counts the past runs on this model and effort.
 */
export function estimatePass(seat: SeatId, model: string | null, effort: Effort | null, task: TaskShape, outcomes: readonly OutcomeCount[] = []): { pass: number; runs: number } {
  const prior = priorPass(seat, model, effort, task);
  const q: Slot = { seat, model, effort, kind: task.kind, difficulty: task.difficulty };
  let s = 0;
  let n = 0;
  let runs = 0;
  for (const o of outcomes) {
    const w = closeness(o, q);
    if (w === 0) continue;
    s += w * o.passed;
    n += w * (o.passed + o.failed);
    if (w >= 0.5) runs += o.passed + o.failed;
  }
  return { pass: (prior * PRIOR_WEIGHT + s) / (PRIOR_WEIGHT + n), runs };
}

// ---- cost ----

/** Usage per run, with the seat's meter and queue folded in. */
export function runCost(seat: SeatId, model: string | null, effort: Effort | null, usagePct = 0, load = 0): number {
  const m = infoFor(seat, model);
  const e = effort ?? m.defaultEffort;
  const u = Math.max(0, Math.min(100, usagePct)) / 100;
  const headroom = 1 + 3 * u * u; // 50% full = 1.75x, 90% full = 3.4x
  const queue = 1 + 0.35 * Math.max(0, load);
  return m.cost * EFFORT_COST[e] * headroom * queue;
}

// ---- candidates ----

/** Efforts the router tries by itself. Higher ones come only from escalation or a pin. */
const AUTO_EFFORTS: readonly Effort[] = ["low", "medium", "high"];

type Pins = { model?: string | null; effort?: Effort | null };

/** Every (model, effort) the router may use for a seat, given its setting and any task pins. */
export function seatOptions(
  seat: SeatId,
  setting: Pick<SeatConfig, "model" | "effort"> | undefined,
  pins: Pins = {},
  available?: readonly string[],
): { model: string | null; effort: Effort | null; autoModel: boolean; autoEffort: boolean }[] {
  const modelSetting = pins.model ?? setting?.model ?? "auto";
  const effortSetting = pins.effort ?? setting?.effort ?? "auto";
  const autoModel = !pins.model && modelSetting === "auto";
  const autoEffort = !pins.effort && effortSetting === "auto";
  // Auto picks only models the account has, when that is known (a free agy plan has Hydrogen only).
  const all = SEAT_MODELS[seat].models.map((m) => m.id);
  const usable = available?.length ? all.filter((id) => available.includes(id)) : all;
  const models: (string | null)[] = autoModel ? (usable.length > 0 ? usable : all) : [modelSetting === "default" ? null : modelSetting];
  const out: { model: string | null; effort: Effort | null; autoModel: boolean; autoEffort: boolean }[] = [];
  for (const model of models) {
    const info = findModel(seat, model);
    let efforts: (Effort | null)[];
    if (autoEffort) {
      // A model the catalog doesn't know: leave its effort to the CLI.
      efforts = info ? AUTO_EFFORTS.filter((e) => info.efforts.includes(e)) : [null];
    } else if (effortSetting === "default" || !isEffort(effortSetting)) {
      efforts = [null];
    } else {
      efforts = [effortSent(seat, model, effortSetting)];
    }
    for (const effort of efforts) out.push({ model, effort, autoModel, autoEffort });
  }
  return out;
}

function settingOf(ctx: RouteContext, seat: SeatId) {
  return ctx.settings.find((s) => s.seat === seat);
}

/** Weighs every candidate for a task across the given seats. */
export function candidates(task: TaskShape, ctx: RouteContext, seats: readonly SeatId[] = ctx.seats, pins: Pins = {}): Candidate[] {
  const out: Candidate[] = [];
  for (const seat of seats) {
    for (const o of seatOptions(seat, settingOf(ctx, seat), pins, ctx.models?.[seat])) {
      const { pass } = estimatePass(seat, o.model, o.effort, task, ctx.outcomes);
      const cost = runCost(seat, o.model, o.effort, ctx.usagePct?.[seat] ?? 0, ctx.load?.[seat] ?? 0);
      out.push({ seat, model: o.model, effort: o.effort, pass, cost, perSuccess: cost / Math.max(pass, 0.01) });
    }
  }
  return out;
}

/** The cheapest per success at or above the floor; else the likeliest to pass. Ties go to the emptier seat. */
export function choose(list: readonly Candidate[], mode: RoutingMode, usagePct: Partial<Record<SeatId, number>> = {}): { pick: Candidate; metFloor: boolean } | null {
  if (list.length === 0) return null;
  const floor = QUALITY_FLOOR[mode];
  const ok = list.filter((c) => c.pass >= floor);
  const tie = (a: Candidate, b: Candidate) => (usagePct[a.seat] ?? 0) - (usagePct[b.seat] ?? 0);
  if (ok.length > 0) {
    const pick = [...ok].sort((a, b) => a.perSuccess - b.perSuccess || tie(a, b))[0]!;
    return { pick, metFloor: true };
  }
  const pick = [...list].sort((a, b) => b.pass - a.pass || a.perSuccess - b.perSuccess || tie(a, b))[0]!;
  return { pick, metFloor: false };
}

function pct(p: number): string {
  return `${Math.round(p * 100)}%`;
}

function describe(c: Candidate): string {
  const m = c.model ? (findModel(c.seat, c.model)?.label ?? c.model) : "its default model";
  const e = c.effort ? `, ${c.effort} effort` : "";
  return `${SEAT_INFO[c.seat].name} on ${m}${e}`;
}

function why(pick: Candidate, metFloor: boolean, mode: RoutingMode, task: TaskShape, runs: number): string {
  const evidence = runs > 0 ? `from ${runs} past run${runs === 1 ? "" : "s"} like it` : "an estimate, no past runs like it yet";
  if (!metFloor) return `${describe(pick)}: nothing reaches the ${pct(QUALITY_FLOOR[mode])} quality bar for a ${task.difficulty} ${task.kind} task, so the likeliest to pass (${pct(pick.pass)}, ${evidence}).`;
  return `${describe(pick)}: the least usage per success that still passes about ${pct(pick.pass)} of the time (${evidence}).`;
}

/** How close (in usage per success) the Chair's suggested seat must be to win a near tie. */
export const HINT_MARGIN = 0.1;

/**
 * Picks the seat, model and effort for a task (plan time).
 * `seat` limits it to one seat (you picked the seat, or it's a fill task that has one).
 * `hint` is the Chair's suggested seat: it wins only a near tie (within HINT_MARGIN).
 * `not` are seats whose role rules the task out: left out while another seat is there.
 */
export function route(task: TaskShape, ctx: RouteContext, opts: { seat?: SeatId; hint?: SeatId; not?: readonly SeatId[]; model?: string | null; effort?: Effort | null } = {}): RouteInfo | null {
  const fit = ctx.seats.filter((s) => !opts.not?.includes(s));
  const seats = opts.seat ? [opts.seat] : fit.length > 0 ? fit : ctx.seats;
  const list = candidates(task, ctx, seats, { model: opts.model, effort: opts.effort });
  const chosen = choose(list, ctx.mode, ctx.usagePct);
  if (!chosen) return null;
  const { metFloor } = chosen;
  let pick = chosen.pick;
  if (opts.hint && pick.seat !== opts.hint) {
    const floor = QUALITY_FLOOR[ctx.mode];
    const near = list
      .filter((c) => c.seat === opts.hint && (metFloor ? c.pass >= floor && c.perSuccess <= pick.perSuccess * (1 + HINT_MARGIN) : c.pass >= pick.pass - HINT_MARGIN / 2))
      .sort((a, b) => a.perSuccess - b.perSuccess)[0];
    if (near) pick = near;
  }
  const { runs } = estimatePass(pick.seat, pick.model, pick.effort, task, ctx.outcomes);
  return {
    seat: pick.seat,
    model: pick.model,
    effort: pick.effort,
    pass: Math.round(pick.pass * 100) / 100,
    cost: Math.round(pick.perSuccess * 100) / 100,
    why: why(pick, metFloor, ctx.mode, task, runs),
  };
}

/**
 * Routes a whole plan: each task in turn, counting the ones already given to a
 * seat as load, so a plan of five easy tasks spreads over the seats (parallel)
 * instead of piling onto the cheapest one.
 */
export function routePlan<
  T extends { kind: TaskKind; difficulty: Difficulty; seat?: SeatId; keepSeat?: boolean; model?: string | null; effort?: Effort | null; key?: string; depends_on?: readonly string[]; not_for?: readonly SeatId[] },
>(tasks: readonly T[], ctx: RouteContext): (RouteInfo | null)[] {
  // Each earlier pick adds queue load to its seat, except for tasks this one
  // waits for (directly or not): those are done before it starts, so they don't compete.
  const byKey = new Map(tasks.flatMap((t) => (t.key ? [[t.key, t] as const] : [])));
  const waitsFor = (t: T): Set<string> => {
    const seen = new Set<string>();
    const stack = [...(t.depends_on ?? [])];
    while (stack.length > 0) {
      const k = stack.pop() as string;
      if (seen.has(k)) continue;
      seen.add(k);
      stack.push(...(byKey.get(k)?.depends_on ?? []));
    }
    return seen;
  };
  const picks: (RouteInfo | null)[] = [];
  tasks.forEach((t, i) => {
    const before = waitsFor(t);
    const load: Partial<Record<SeatId, number>> = { ...ctx.load };
    for (let j = 0; j < i; j++) {
      const p = picks[j];
      const k = tasks[j]?.key;
      if (p && !(k && before.has(k))) load[p.seat] = (load[p.seat] ?? 0) + 1;
    }
    picks.push(route(t, { ...ctx, load }, { seat: t.keepSeat ? t.seat : undefined, hint: t.seat, not: t.not_for, model: t.model, effort: t.effort }));
  });
  return picks;
}

// ---- run time ----

export type RunPick = { model: string | null; effort: Effort | null; why: string };

/**
 * The model and effort a run starts with, for a seat that's already chosen.
 * Order: the task's own pin, then the seat's setting ("default" = no flag), and
 * "auto" asks the router. On a later round after the check failed, the
 * auto-picked parts go one step up: effort first, then a stronger model. What you
 * chose since that round counts as it is.
 */
export function pickForRun(
  seat: SeatId,
  task: TaskShape & { model: string | null; effort: Effort | null },
  ctx: RouteContext,
  previous: { model: string | null; effort: Effort | null } | null,
): RunPick {
  const setting = settingOf(ctx, seat);
  const options = seatOptions(seat, setting, { model: task.model, effort: task.effort }, ctx.models?.[seat]);
  const autoModel = options[0]?.autoModel ?? false;
  const autoEffort = options[0]?.autoEffort ?? false;

  const chosen = autoModel ? null : (options[0]?.model ?? null);
  if (chosen && ctx.refused?.[seat]?.has(chosen)) return { model: null, effort: null, why: `${SEAT_INFO[seat].name} on its own default model, because it refused ${refusedAdvice(seat, chosen, task.model !== null)}` };

  // A model you chose since the last round is a new start: raising the old one would ignore you.
  const sameModel = autoModel || options[0]?.model === previous?.model;
  if (previous && sameModel && (autoModel || autoEffort)) {
    const from = autoEffort ? previous : { model: previous.model, effort: options[0]?.effort ?? null };
    const up = escalate(seat, from, { autoModel, autoEffort }, ctx.models?.[seat]);
    if (up) return up;
    // At the top already: the same again, since a fresh pick would be a weaker one.
    if (findModel(seat, from.model)) return { ...from, why: `The check failed last round. ${describe({ seat, ...from, pass: 0, cost: 0, perSuccess: 0 })} again: there is nothing stronger to step up to.` };
  }

  if (!autoModel && !autoEffort) {
    const o = options[0] ?? { model: null, effort: null };
    const source = task.model || task.effort ? "set on this task" : "this seat's setting";
    return { model: o.model, effort: o.effort, why: `${describe({ ...o, seat, pass: 0, cost: 0, perSuccess: 0 })}: ${source}.` };
  }
  const r = route(task, ctx, { seat, model: task.model, effort: task.effort });
  if (!r) return { model: null, effort: null, why: "The CLI's own defaults." };
  return { model: r.model, effort: r.effort, why: r.why };
}

/** "Opus, the model set on this task. Pick another one there, ...": what to do about a model you chose and the CLI refused. */
export function refusedAdvice(seat: SeatId, model: string, onTask: boolean): string {
  const label = findModel(seat, model)?.label ?? model;
  return `${label}, the model you set ${onTask ? "on this task. Pick another one there" : "for this AI. Pick another one in Models and usage"}, or restart Roundtable to try it again.`;
}

/**
 * One step up after a failed check, for the parts Roundtable picks by itself:
 * the next effort the model takes (up to extra high), else the next stronger
 * model at its default effort. null = nothing left to raise.
 */
export function escalate(
  seat: SeatId,
  previous: { model: string | null; effort: Effort | null },
  auto: { autoModel: boolean; autoEffort: boolean },
  available?: readonly string[],
): RunPick | null {
  const info = findModel(seat, previous.model);
  if (auto.autoEffort && info) {
    const next = nextEffort(info, previous.effort);
    if (next && next !== "max") {
      return { model: previous.model, effort: next, why: `The check failed last round, so ${describe({ seat, model: previous.model, effort: next, pass: 0, cost: 0, perSuccess: 0 })} (one step more effort).` };
    }
  }
  if (auto.autoModel && info) {
    const stronger = strongerModel(seat, info.id, available?.length ? available : undefined);
    if (stronger) {
      const own = previous.effort && !stronger.efforts.includes(previous.effort) ? effortSent(seat, stronger.id, previous.effort) : previous.effort;
      const effort = auto.autoEffort ? stronger.defaultEffort : own;
      return { model: stronger.id, effort, why: `The check failed last round, so ${describe({ seat, model: stronger.id, effort, pass: 0, cost: 0, perSuccess: 0 })} (a stronger model).` };
    }
  }
  return null;
}

/**
 * A CLI refusing a model or effort it doesn't know fails fast with words like these. Kept
 * close to the real messages: a match runs the seat a second time.
 */
const MODEL_PROBLEMS = [
  /\b(model|reasoning[_ ]effort|effort)\b[^\n]{0,80}\b(not (found|supported|exist|available)|unknown|invalid|unsupported|does not exist|isn't (available|supported))\b|\b(unknown|invalid|unsupported|unrecognized) (model|reasoning|effort)/i,
  /\bnot (?:recognized as a |a )(?:recognized |known |valid |supported )?model\b/i,
  /\bmodel\b[^\n.]{0,40}\brequires a newer version of (?:codex|claude|antigravity|agy|the (?:codex |claude |antigravity )?cli)\b/i,
  /\b(?:opus|sonnet|haiku|fable)(?: \d[\d.]*)? is not available (?:with|on|for|in)\b/i,
  /\bissue with the selected model\b/i,
  // An older CLI without the flag.
  /\b(?:unknown|unrecognized|unexpected|invalid|undefined) (?:flag|option|argument)[^\n]{0,20}-effort\b|not defined: -+effort\b/i,
];

/** True when an error reads like the CLI refused the model or effort Roundtable passed. */
export function modelRefused(text: string | null | undefined): boolean {
  return !!text && MODEL_PROBLEMS.some((re) => re.test(text));
}

/** The check runs one effort step higher for hard tasks, when the table leaves check effort to Roundtable. */
export function checkEffortFor(difficulty: Difficulty | null, tableEffort: Effort | null): Effort | null {
  if (tableEffort) return tableEffort;
  return difficulty === "hard" ? "high" : null;
}
