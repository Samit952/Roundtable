// The models and effort levels each seat's CLI takes, and the words Roundtable
// uses to route work: a task's kind and difficulty, and the table's routing mode.
// Shared by the server (flags, the router) and the web app (the pickers).
//
// Every model name and flag here was looked up in the CLIs' own docs on
// 2026-12-13 (see SOURCES). The cost numbers are Roundtable's rough guesses at
// how fast a model uses up its seat's plan, lightest model of a seat = 1; no CLI
// publishes them. The router learns success rates from real outcomes, so a wrong
// guess here costs a few runs, not quality.
import type { SeatId } from "./types.js";

/** Effort (reasoning) levels, lowest first. Not every model takes every level. */
export const EFFORT_LEVELS = ["low", "medium", "high", "xhigh", "max"] as const;
export type Effort = (typeof EFFORT_LEVELS)[number];

export const EFFORT_NAMES: Record<Effort, string> = { low: "Low", medium: "Medium", high: "High", xhigh: "Extra high", max: "Max" };

/** How strong a model is, for the router's starting guess. */
export type Tier = "light" | "standard" | "heavy";

export type ModelInfo = {
  /** What goes after the CLI's model flag (agy: the base of the slug, see agySlug). */
  id: string;
  label: string;
  tier: Tier;
  /** Rough usage per run against this seat's own plan, lightest model of the seat = 1. */
  cost: number;
  /** Effort levels this model takes, lowest first. */
  efforts: readonly Effort[];
  /** The CLI's own default effort for it, when known. */
  defaultEffort: Effort;
  /** One plain line for the picker. */
  note: string;
};

export type SeatModels = {
  /** Models in the order the picker shows them, lightest first. */
  models: readonly ModelInfo[];
  /** Where the names and flags came from. */
  source: string;
};

const CLAUDE_EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const satisfies readonly Effort[];
const CODEX_EFFORTS = ["low", "medium", "high", "xhigh"] as const satisfies readonly Effort[];

/** The catalog. A model not listed here can still be typed in (see isModelName). */
export const SEAT_MODELS: Record<SeatId, SeatModels> = {
  claude: {
    // `claude --model <alias|name> --effort <level>`; aliases follow the newest version.
    source: "https://code.claude.com/docs/en/model-config",
    models: [
      { id: "haiku", label: "Haiku", tier: "light", cost: 1, efforts: CLAUDE_EFFORTS, defaultEffort: "medium", note: "Fastest, for simple tasks" },
      { id: "sonnet", label: "Sonnet", tier: "standard", cost: 3, efforts: CLAUDE_EFFORTS, defaultEffort: "medium", note: "Everyday coding" },
      { id: "opus", label: "Opus", tier: "heavy", cost: 5, efforts: CLAUDE_EFFORTS, defaultEffort: "medium", note: "Complex reasoning" },
      { id: "fable", label: "Fable", tier: "heavy", cost: 8, efforts: CLAUDE_EFFORTS, defaultEffort: "medium", note: "The most capable; uses the plan fastest" },
    ],
  },
  codex: {
    // `codex exec -m <model> -c model_reasoning_effort=<level>`; levels vary by model.
    source: "https://learn.chatgpt.com/docs/models (and `codex debug models`)",
    models: [
      { id: "gpt-6-luna", label: "GPT-6 Luna", tier: "light", cost: 1, efforts: CODEX_EFFORTS, defaultEffort: "medium", note: "Most efficient, for high-volume work" },
      { id: "gpt-6.1-terra", label: "GPT-6.1 Terra", tier: "light", cost: 1.5, efforts: CODEX_EFFORTS, defaultEffort: "medium", note: "Fast and efficient (Codex CLI 0.159.0 or newer)" },
      { id: "gpt-6.2-sol", label: "GPT-6.2 Sol", tier: "standard", cost: 3, efforts: CODEX_EFFORTS, defaultEffort: "medium", note: "Everyday work, the paid-plan default" },
      { id: "gpt-6.3-astra", label: "GPT-6.3 Astra", tier: "heavy", cost: 6, efforts: CODEX_EFFORTS, defaultEffort: "medium", note: "Demanding work" },
    ],
  },
  agy: {
    // `agy --model <slug>`; a slug is "<model>-<effort>", as `agy models` lists them.
    // Headless mode exits with an error for a slug it doesn't know.
    source: "https://antigravity.google/docs/models and https://antigravity.google/docs/cli/headless (and `agy models`)",
    models: [
      { id: "gemini-4-hydrogen", label: "Gemini 4 Hydrogen", tier: "light", cost: 1, efforts: ["low", "medium", "high", "xhigh"], defaultEffort: "medium", note: "Fast everyday model, every plan" },
      { id: "gemini-4-carbon", label: "Gemini 4 Carbon", tier: "standard", cost: 2.5, efforts: ["low", "medium", "high"], defaultEffort: "medium", note: "Paid Pro plans, shared quota" },
      { id: "gemini-4-neon", label: "Gemini 4 Neon", tier: "heavy", cost: 4, efforts: ["low", "medium", "high", "xhigh"], defaultEffort: "high", note: "The default; the most reasoning (Pro and Ultra)" },
    ],
  },
};

/** Where the CLIs' model and effort options are documented. */
export const SOURCES: Record<SeatId, string> = {
  claude: SEAT_MODELS.claude.source,
  codex: SEAT_MODELS.codex.source,
  agy: SEAT_MODELS.agy.source,
};

/**
 * A seat's or the Chair's model setting: "auto" = Roundtable picks per task,
 * "default" = no flag (the CLI's own default), else a model id.
 */
export type ModelSetting = "auto" | "default" | string;
/** Same for effort: "auto", "default", or a level. */
export type EffortSetting = "auto" | "default" | Effort;

/** Anything that may be passed as a model flag: letters, digits, . _ - [ ] (also custom names like opus[1m]). */
export function isModelName(s: string): boolean {
  return /^[A-Za-z0-9][\w.[\]-]{0,59}$/.test(s);
}

export function isEffort(s: unknown): s is Effort {
  return typeof s === "string" && (EFFORT_LEVELS as readonly string[]).includes(s);
}

export function findModel(seat: SeatId | string, id: string | null | undefined): ModelInfo | null {
  if (!id || !Object.hasOwn(SEAT_MODELS, seat)) return null;
  return SEAT_MODELS[seat as SeatId].models.find((m) => m.id === id) ?? null;
}

export function modelLabel(seat: SeatId | string, id: string | null | undefined): string {
  if (!id) return "CLI default";
  return findModel(seat, id)?.label ?? id;
}

/** The agy slug for a model and effort: the effort is part of the name. Unknown effort → the model's default. */
export function agySlug(id: string, effort: Effort | null): string {
  const m = findModel("agy", id);
  if (!m) return id;
  const e = effort && m.efforts.includes(effort) ? effort : m.defaultEffort;
  return `${m.id}-${e}`;
}

/** The effort levels to offer for a seat: its model's, or for a model that isn't picked or isn't known, all that the seat's CLI takes. */
export function seatEfforts(seat: SeatId, model: string | null | undefined): readonly Effort[] {
  const own = findModel(seat, model)?.efforts;
  return own ?? EFFORT_LEVELS.filter((e) => SEAT_MODELS[seat].models.some((m) => m.efforts.includes(e)));
}

/** The level that really goes to the CLI: the nearest one it takes, or null when none can be passed. */
export function effortSent(seat: SeatId, model: string | null | undefined, want: Effort | null | undefined): Effort | null {
  // agy: a typed-in model name has its effort in it already.
  if (!want || (seat === "agy" && model && !findModel(seat, model))) return null;
  const at = (e: Effort) => Math.abs(EFFORT_LEVELS.indexOf(e) - EFFORT_LEVELS.indexOf(want));
  const start = findModel(seat, model)?.defaultEffort ?? "medium";
  return seatEfforts(seat, model).reduce((best, e) => (at(e) < at(best) ? e : best), start);
}

/** One step up from an effort, within what the model takes; null at the top. */
export function nextEffort(model: ModelInfo, effort: Effort | null): Effort | null {
  const current = effort && model.efforts.includes(effort) ? effort : model.defaultEffort;
  const i = model.efforts.indexOf(current);
  return model.efforts[i + 1] ?? null;
}

/** The next stronger model of the same seat (by cost) that the account can use (`available`, when known), or null. */
export function strongerModel(seat: SeatId, id: string, available?: readonly string[]): ModelInfo | null {
  const list = SEAT_MODELS[seat].models;
  const m = findModel(seat, id);
  if (!m) return null;
  return list.filter((x) => x.cost > m.cost && (!available || available.includes(x.id))).sort((a, b) => a.cost - b.cost)[0] ?? null;
}

// ---- What the Chair can run on ----

/** Seats the Chair can plan and check with: both read a request on stdin and answer once (A8). */
export const CHAIR_SEAT_IDS = ["claude", "codex"] as const satisfies readonly SeatId[];

/** The Chair's default models per Chair seat: plan with a light one, check with a stronger one (A8). */
export const CHAIR_DEFAULTS: Record<(typeof CHAIR_SEAT_IDS)[number], { plan: string; check: string }> = {
  claude: { plan: "haiku", check: "sonnet" },
  codex: { plan: "gpt-6.1-terra", check: "gpt-6.2-sol" },
};

// ---- Routing words ----

/** What kind of work a task is. The Chair names it; a keyword guess fills in when it doesn't. */
export const TASK_KINDS = ["ui", "feature", "bugfix", "refactor", "tests", "docs", "research", "media", "config", "other"] as const;
export type TaskKind = (typeof TASK_KINDS)[number];

export const KIND_NAMES: Record<TaskKind, string> = {
  ui: "UI",
  feature: "Feature",
  bugfix: "Bug fix",
  refactor: "Refactor",
  tests: "Tests",
  docs: "Docs",
  research: "Research",
  media: "Media",
  config: "Config",
  other: "Other",
};

export const DIFFICULTIES = ["easy", "medium", "hard"] as const;
export type Difficulty = (typeof DIFFICULTIES)[number];

/** How the router trades usage against quality, per table. */
export const ROUTING_MODES = ["save", "balanced", "quality"] as const;
export type RoutingMode = (typeof ROUTING_MODES)[number];

export const ROUTING_MODE_NAMES: Record<RoutingMode, string> = { save: "Save usage", balanced: "Balanced", quality: "Best quality" };

/**
 * The lowest expected chance of passing the check that a pick may have, per mode.
 * Among picks at or above it, the router takes the one with the lowest usage per success.
 */
export const QUALITY_FLOOR: Record<RoutingMode, number> = { save: 0.6, balanced: 0.75, quality: 0.9 };

export function isTaskKind(s: unknown): s is TaskKind {
  return typeof s === "string" && (TASK_KINDS as readonly string[]).includes(s);
}
export function isDifficulty(s: unknown): s is Difficulty {
  return typeof s === "string" && (DIFFICULTIES as readonly string[]).includes(s);
}
export function isRoutingMode(s: unknown): s is RoutingMode {
  return typeof s === "string" && (ROUTING_MODES as readonly string[]).includes(s);
}
