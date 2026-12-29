// The Chair answers in JSON (A8). These schemas check every answer, and every
// plan the user edits, before anything is saved. Pure code, tested directly.
import { z } from "zod";
import { DIFFICULTIES, EFFORT_LEVELS, TASK_KINDS, isModelName } from "../../shared/models.js";
import { clip } from "../seats/claude-stream.js";
import { SEAT_IDS, SEAT_INFO, type FillPlan, type Plan, type SeatId } from "../../shared/types.js";

export const MAX_PLAN_TASKS = 12;
/** So many one-line tasks fit in one answer. */
export const MAX_FILL_TASKS = 50;

const text = (max: number, what: string) => z.string().trim().max(max, `Keep ${what} under ${max} characters`);
const orNothing = (max: number, what: string) => text(max, what).nullish().transform((t) => t ?? "");
const title = z.string().trim().min(1, "Every task needs a title").max(200, "Keep each title under 200 characters");
/** What some models write in a list where nothing goes. */
const NOTHING = /^(?:none|nothing|no problems?(?: found)?|n\/a)\.?$/i;
const seat = z.enum(SEAT_IDS, { error: `seat must be one of: ${SEAT_IDS.join(", ")}` });
const acceptance = z
  .array(text(500, "each criterion"))
  .max(20, "Keep acceptance under 20 criteria")
  .nullish()
  .transform((list) => (list ?? []).filter((c) => c.length > 0));

// Routing words. A wrong kind or difficulty from the Chair doesn't fail the plan:
// it's dropped and Roundtable guesses it from the task's words instead.
const routing = {
  kind: z.enum(TASK_KINDS).optional().catch(undefined),
  difficulty: z.enum(DIFFICULTIES).optional().catch(undefined),
  /** Seats whose role rules this task out. */
  not_for: z.array(seat).optional().catch(undefined),
  /** A model or effort you pinned in plan review; null = picked per task. */
  model: z.string().trim().refine(isModelName, "model must be a model name like sonnet or gpt-6.2-sol").nullable().optional(),
  effort: z.enum(EFFORT_LEVELS).nullable().optional(),
  /** The router's pick, for showing only: recomputed, never trusted. */
  route: z
    .object({
      seat,
      model: z.string().nullable(),
      effort: z.enum(EFFORT_LEVELS).nullable(),
      pass: z.number(),
      cost: z.number(),
      why: z.string().max(600),
    })
    .optional()
    .catch(undefined),
};

const planTask = z.object({
  key: z.string().trim().min(1, "Every task needs a key").max(20, "Keep keys short, like t1"),
  title,
  details: orNothing(20_000, "details"),
  seat,
  why_this_seat: orNothing(300, "why_this_seat"),
  acceptance,
  depends_on: z.array(z.string().trim()).max(MAX_PLAN_TASKS).nullish().transform((l) => l ?? []),
  ...routing,
});

export const planSchema = z
  .object({
    summary: orNothing(2000, "the summary"),
    tasks: z.array(planTask).min(1, "A plan needs at least one task").max(MAX_PLAN_TASKS, `Keep a plan to ${MAX_PLAN_TASKS} tasks or fewer`),
  })
  .superRefine((plan, ctx) => {
    // Each problem in the Chair's words (its keys) and in yours (the number on the page).
    const add = (say: (name: (key: string) => string) => string) =>
      ctx.addIssue({ code: "custom", message: say((k) => k), params: { you: say((k) => String(plan.tasks.findIndex((t) => t.key === k) + 1 || k)) } });
    const keys = new Set<string>();
    for (const t of plan.tasks) {
      if (keys.has(t.key)) ctx.addIssue({ code: "custom", message: `Two tasks share the key "${t.key}"` });
      keys.add(t.key);
    }
    for (const t of plan.tasks) {
      for (const d of t.depends_on) {
        if (d === t.key) add((n) => `Task ${n(t.key)} can't wait for itself`);
        else if (!keys.has(d)) add((n) => `Task ${n(t.key)} waits for "${d}", which isn't a task in this plan`);
      }
    }
    const loop = findLoop(plan.tasks);
    if (loop && loop.length > 2) {
      const you = loop.map((k) => `Task ${plan.tasks.findIndex((t) => t.key === k) + 1}`).join(" → ");
      ctx.addIssue({ code: "custom", message: `Tasks wait for each other in a loop: ${loop.join(" → ")}`, params: { you: `Tasks wait for each other in a loop: ${you}` } });
    }
  });

const fillTask = z.object({
  id: z.coerce.number().int().positive(),
  title,
  details: orNothing(20_000, "details"),
  seat,
  why_this_seat: orNothing(300, "why_this_seat"),
  acceptance,
  ...routing,
});

export const fillSchema = z.object({
  summary: orNothing(2000, "the summary"),
  tasks: z.array(fillTask).min(1, "Fill in at least one task").max(MAX_FILL_TASKS),
});

/** A loop in depends_on, as the keys around it, or null. */
export function findLoop(tasks: { key: string; depends_on: string[] }[]): string[] | null {
  const deps = new Map(tasks.map((t) => [t.key, t.depends_on]));
  const state = new Map<string, "visiting" | "done">();
  const path: string[] = [];
  const visit = (key: string): string[] | null => {
    if (state.get(key) === "done") return null;
    if (state.get(key) === "visiting") return [...path.slice(path.indexOf(key)), key];
    state.set(key, "visiting");
    path.push(key);
    for (const d of deps.get(key) ?? []) {
      if (!deps.has(d)) continue;
      const loop = visit(d);
      if (loop) return loop;
    }
    path.pop();
    state.set(key, "done");
    return null;
  };
  for (const t of tasks) {
    const loop = visit(t.key);
    if (loop) return loop;
  }
  return null;
}

export type Checked<T> = { ok: true; value: T } | { ok: false; error: string };

/** Up to five zod problems in one line each, with where they are. */
export function describeIssues(err: z.ZodError): string {
  return err.issues
    .slice(0, 5)
    .map((i) => (i.path.length > 0 ? `${i.path.join(".")}: ${i.message}` : i.message))
    .join("\n");
}

/** Who reads what is wrong: the Chair (field names and keys) or you (labels and numbers on the page). */
export type Reader = "chair" | "you";

/** The same problems for the person at the plan editor. */
function issuesForYou(err: z.ZodError, taskName: (index: number) => string): string {
  return err.issues
    .slice(0, 5)
    .map((i) => {
      const you = i.code === "custom" ? (i.params?.you as string | undefined) : undefined;
      const words = (you ?? i.message)
        .replace("Keep acceptance under 20 criteria", 'Keep "Done when" under 20 lines')
        .replace("Keep each criterion under", 'Keep each line of "Done when" under')
        .replace("Keep why_this_seat under", 'Keep "Why this seat" under');
      return i.path[0] === "tasks" && typeof i.path[1] === "number" ? `${taskName(i.path[1])}: ${words}` : words;
    })
    .join("\n");
}

/** Where the object that starts at `at` ends (after its last brace), or -1. Braces inside strings don't count. */
function objectEnd(text: string, at: number): number {
  let depth = 0;
  let inString = false;
  for (let i = at; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (c === "\\") i++;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return i + 1;
  }
  return -1;
}

function parseObject(text: string): Checked<unknown> {
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch (err) {
    return { ok: false, error: `The JSON doesn't parse: ${(err as Error).message}` };
  }
}

/**
 * The JSON object in an answer. Models sometimes wrap it in a ```json fence, add a line
 * before it, or answer twice to correct themselves: the last object counts. Code blocks
 * and braces inside its strings, or in the words around it, don't.
 */
export function extractJson(answer: string): Checked<unknown> {
  const all = extractAll(answer);
  return all[all.length - 1] as Checked<unknown>;
}

/** Every JSON object in an answer, in order; always at least one entry. */
function extractAll(answer: string): Checked<unknown>[] {
  const body = answer.trim();
  const start = body.indexOf("{");
  const end = body.lastIndexOf("}");
  if (start === -1 || end <= start) return [{ ok: false, error: "The answer has no JSON object in it." }];
  const whole = parseObject(body.slice(start, end + 1));
  if (whole.ok) return [whole];
  const found: Checked<unknown>[] = [];
  for (let at = start; at !== -1; ) {
    // An object starts with a quoted key; "{footer}" in a sentence is something else.
    if (!/^\{\s*"/.test(body.slice(at, at + 200))) {
      at = body.indexOf("{", at + 1);
      continue;
    }
    const to = objectEnd(body, at);
    found.push(parseObject(body.slice(at, to === -1 ? undefined : to)));
    at = to === -1 ? -1 : body.indexOf("{", to);
  }
  return found.length > 0 ? found : [whole];
}

function seatsProblem(tasks: { seat: SeatId }[], enabled: readonly SeatId[], reader: Reader): string | null {
  const off = [...new Set(tasks.map((t) => t.seat).filter((s) => !enabled.includes(s)))];
  if (off.length === 0) return null;
  if (reader === "you") return `${off.map((s) => SEAT_INFO[s].name).join(" and ")} ${off.length === 1 ? "is" : "are"} off at this table. Turn ${off.length === 1 ? "it" : "them"} on, or pick another seat.`;
  return `These seats are turned off or out of usage, or not set up, so they can't take tasks: ${off.map((s) => `${s} (${SEAT_INFO[s].name})`).join(", ")}. Use only: ${enabled.join(", ")}.`;
}

/** Checks a goal plan: the schema, then that every seat is on at this table. */
export function checkPlan(raw: unknown, enabled: readonly SeatId[], reader: Reader = "chair"): Checked<Plan> {
  const parsed = planSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, error: reader === "you" ? issuesForYou(parsed.error, (i) => `Task ${i + 1}`) : describeIssues(parsed.error) };
  const off = seatsProblem(parsed.data.tasks, enabled, reader);
  return off ? { ok: false, error: off } : { ok: true, value: parsed.data };
}

/** Checks a fill plan: the schema, the seats, and that it fills exactly the tasks asked about. */
export function checkFill(raw: unknown, enabled: readonly SeatId[], taskIds: readonly number[], reader: Reader = "chair"): Checked<FillPlan> {
  const parsed = fillSchema.safeParse(raw);
  if (!parsed.success) {
    const ids = (raw as { tasks?: { id?: unknown }[] } | null)?.tasks;
    return { ok: false, error: reader === "you" ? issuesForYou(parsed.error, (i) => `Task #${String(ids?.[i]?.id ?? i + 1)}`) : describeIssues(parsed.error) };
  }
  const ids = parsed.data.tasks.map((t) => t.id);
  const unknown = ids.filter((id) => !taskIds.includes(id));
  if (unknown.length > 0) return { ok: false, error: `Only fill in the tasks you were given (${taskIds.map((i) => `#${i}`).join(", ")}). Not these: ${unknown.map((i) => `#${i}`).join(", ")}.` };
  if (new Set(ids).size !== ids.length) return { ok: false, error: "Each task should appear once." };
  const off = seatsProblem(parsed.data.tasks, enabled, reader);
  return off ? { ok: false, error: off } : { ok: true, value: parsed.data };
}

/** Words of the Chair's that nobody works from are cut when they are too long: no reason to ask it again. */
function cutNotes(plan: unknown): unknown {
  const cut = (o: unknown, key: string, max: number): unknown => {
    const v = o && typeof o === "object" ? (o as Record<string, unknown>)[key] : null;
    return typeof v === "string" ? { ...(o as object), [key]: clip(v.trim(), max) } : o;
  };
  const p = cut(plan, "summary", 2000);
  const tasks = p && typeof p === "object" ? (p as { tasks?: unknown }).tasks : null;
  return Array.isArray(tasks) ? { ...(p as object), tasks: tasks.map((t) => cut(t, "why_this_seat", 300)) } : p;
}

/** Reads a goal plan out of the Chair's answer text. */
export function readPlanAnswer(answer: string, enabled: readonly SeatId[]): Checked<Plan> {
  const json = extractJson(answer);
  return json.ok ? checkPlan(cutNotes(json.value), enabled) : json;
}

/** Reads a fill plan out of the Chair's answer text. */
export function readFillAnswer(answer: string, enabled: readonly SeatId[], taskIds: readonly number[]): Checked<FillPlan> {
  const json = extractJson(answer);
  const fill = json.ok ? checkFill(cutNotes(json.value), enabled, taskIds) : json;
  if (!fill.ok) return fill;
  const missing = taskIds.filter((id) => !fill.value.tasks.some((t) => t.id === id));
  return missing.length === 0 ? fill : { ok: false, error: `Fill in every task you were given. Missing: ${missing.map((i) => `#${i}`).join(", ")}.` };
}

/** What the Chair answers when it checks a run (A8). */
export type CheckVerdict = { pass: boolean; problems: string[]; feedback_for_seat: string; minor: string[] };

export const checkSchema = z.object({
  pass: z.boolean({ error: "pass must be true or false" }),
  problems: z.array(text(1000, "each problem")).max(20, "Keep problems under 20").nullish().transform((l) => (l ?? []).filter((p) => p.length > 0 && !NOTHING.test(p))),
  feedback_for_seat: orNothing(8000, "feedback_for_seat"),
  minor: z.array(z.string()).nullish().transform((l) => (l ?? []).map((m) => clip(m.trim(), 500)).filter((m) => m.length > 0).slice(0, 20)),
});

/** Reads the Chair's verdict out of its answer text. A fail must say what to fix, and a pass can't follow a fail. */
export function readCheckAnswer(answer: string): Checked<CheckVerdict> {
  const all = extractAll(answer);
  const json = all[all.length - 1] as Checked<unknown>;
  if (!json.ok) return json;
  const parsed = checkSchema.safeParse(json.value);
  if (!parsed.success) return { ok: false, error: describeIssues(parsed.error) };
  const v = parsed.data;
  // A correction, or only an example of what it would say later: work goes to GitHub on a pass, so it isn't guessed.
  if (v.pass && all.some((o) => o.ok && (o.value as { pass?: unknown } | null)?.pass === false)) return { ok: false, error: "The answer holds both a fail and a pass. Give one JSON object with the verdict you mean." };
  if (!v.pass && v.problems.length === 0 && !v.feedback_for_seat) return { ok: false, error: "A failed check needs problems or feedback_for_seat, so the seat knows what to fix." };
  return { ok: true, value: v };
}
