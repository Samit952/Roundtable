// run_outcomes (A8 "learning from outcomes"): one row per run that got a verdict,
// with what it ran on, what it used, and how it went. The router reads the
// counts; GET /api/outcomes/export hands the rows out as JSON Lines, a format a
// small routing model can be trained on later (docs/ROUTING-DATA.md).
import type { Database } from "better-sqlite3";
import { isDifficulty, isEffort, isTaskKind } from "../../shared/models.js";
import { SEAT_IDS, isSeatId, type RoutingStat, type SeatId } from "../../shared/types.js";
import type { OutcomeCount } from "../routing/router.js";
import { classifyTask } from "../routing/classify.js";
import { clip } from "../seats/claude-stream.js";
import { redactSecrets } from "../secrets.js";

/**
 * How a run went. pass / fail_check: the Chair's check (or the check command).
 * fail_run: the seat crashed or reported an error. limit: it ran out of usage
 * (not counted for or against it). user_approved / user_rejected: your own verdict,
 * which replaces the Chair's for that run.
 */
export const OUTCOME_RESULTS = ["pass", "fail_check", "fail_run", "limit", "user_approved", "user_rejected"] as const;
export type OutcomeResult = (typeof OUTCOME_RESULTS)[number];

const PASSED = "('pass', 'user_approved')";
const FAILED = "('fail_check', 'fail_run', 'user_rejected')";

/** Your verdict outranks the Chair's, which outranks a crash: a later, weaker result never overwrites a stronger one. */
const RANK: Record<OutcomeResult, number> = { limit: 0, fail_run: 1, pass: 2, fail_check: 2, user_approved: 3, user_rejected: 3 };

type Joined = {
  run_id: number;
  task_id: number;
  table_id: number;
  seat: string;
  model: string | null;
  effort: string | null;
  kind: string | null;
  difficulty: string | null;
  round: number;
  routing_mode: string | null;
  chair_seat: string | null;
  check_model: string | null;
  duration_ms: number | null;
  turns: number | null;
  usage: string | null;
  files: string;
  more_files: number;
  lines_added: number | null;
  lines_removed: number | null;
  title: string;
  details: string;
  acceptance: string;
  started_at: string;
  ended_at: string | null;
};

function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

/**
 * Records (or upgrades) the outcome of a run. Never throws: losing one row of
 * learning data must not break a check or an approval.
 */
export function recordOutcome(db: Database, runId: number, result: OutcomeResult, extra: { commandPassed?: boolean | null; problems?: number } = {}): boolean {
  try {
    const r = db
      .prepare(
        `SELECT r.id AS run_id, r.task_id, t.table_id, r.seat, r.model, r.effort, t.kind, t.difficulty, r.round,
                tb.routing_mode, tb.chair_seat, tb.check_model, r.duration_ms, r.turns, r.usage, r.files, r.more_files,
                r.lines_added, r.lines_removed, t.title, t.details, t.acceptance, r.started_at, r.ended_at
           FROM runs r JOIN tasks t ON t.id = r.task_id JOIN tables tb ON tb.id = t.table_id
          WHERE r.id = ?`,
      )
      .get(runId) as Joined | undefined;
    if (!r) return false;

    const prior = db.prepare("SELECT result FROM run_outcomes WHERE run_id = ?").get(runId) as { result: OutcomeResult } | undefined;
    if (prior && RANK[prior.result] > RANK[result]) return false;

    let usage: Record<string, unknown> = {};
    try {
      usage = r.usage ? (JSON.parse(r.usage) as Record<string, unknown>) : {};
    } catch {
      usage = {};
    }
    let files = 0;
    try {
      const f: unknown = JSON.parse(r.files);
      files = (Array.isArray(f) ? f.length : 0) + r.more_files;
    } catch {
      files = 0;
    }
    // A task you wrote yourself may have no kind or difficulty: record the same guess the router used.
    let acceptance: string[] = [];
    try {
      const a: unknown = JSON.parse(r.acceptance);
      acceptance = Array.isArray(a) ? a.filter((x): x is string => typeof x === "string") : [];
    } catch {
      acceptance = [];
    }
    const guess = !isTaskKind(r.kind) || !isDifficulty(r.difficulty) ? classifyTask({ title: r.title, details: r.details, acceptance }) : null;
    const kind = isTaskKind(r.kind) ? r.kind : (guess?.kind ?? null);
    const difficulty = isDifficulty(r.difficulty) ? r.difficulty : (guess?.difficulty ?? null);
    // A run's duration from its seat, else from its start and end times.
    const duration = r.duration_ms ?? (r.ended_at ? Math.max(0, Date.parse(r.ended_at) - Date.parse(r.started_at)) || null : null);

    db.prepare(
      `INSERT INTO run_outcomes (run_id, task_id, table_id, seat, model, effort, kind, difficulty, round, result, routing_mode, chair_seat,
                                 check_model, command_passed, problems, duration_ms, turns, input_tokens, output_tokens, cached_tokens,
                                 reasoning_tokens, cost_usd, files_changed, lines_added, lines_removed, title, details)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(run_id) DO UPDATE SET
         result = excluded.result,
         kind = excluded.kind, difficulty = excluded.difficulty,
         command_passed = COALESCE(excluded.command_passed, run_outcomes.command_passed),
         problems = MAX(excluded.problems, run_outcomes.problems),
         duration_ms = excluded.duration_ms, turns = excluded.turns,
         input_tokens = excluded.input_tokens, output_tokens = excluded.output_tokens,
         cached_tokens = excluded.cached_tokens, reasoning_tokens = excluded.reasoning_tokens, cost_usd = excluded.cost_usd,
         files_changed = excluded.files_changed, lines_added = excluded.lines_added, lines_removed = excluded.lines_removed,
         updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
    ).run(
      r.run_id,
      r.task_id,
      r.table_id,
      r.seat,
      r.model,
      r.effort,
      kind,
      difficulty,
      r.round,
      result,
      r.routing_mode,
      r.chair_seat,
      r.check_model,
      extra.commandPassed === undefined || extra.commandPassed === null ? null : extra.commandPassed ? 1 : 0,
      extra.problems ?? 0,
      duration,
      r.turns,
      num(usage.input),
      num(usage.output),
      num(usage.cached),
      num(usage.reasoning),
      num(usage.costUsd),
      files,
      r.lines_added,
      r.lines_removed,
      clip(redactSecrets(r.title), 300),
      clip(redactSecrets(r.details), 4000),
    );
    return true;
  } catch (err) {
    console.error("Couldn't record a run outcome:", err instanceof Error ? err.message : err);
    return false;
  }
}

/** Records your verdict on a task's latest finished run. */
export function recordTaskVerdict(db: Database, taskId: number, result: "user_approved" | "user_rejected"): boolean {
  const row = db.prepare("SELECT id FROM runs WHERE task_id = ? AND status = 'finished' ORDER BY id DESC LIMIT 1").get(taskId) as { id: number } | undefined;
  return row ? recordOutcome(db, row.id, result) : false;
}

/** Pass and fail counts per (seat, model, effort, kind, difficulty), for the router. */
export function outcomeCounts(db: Database): OutcomeCount[] {
  const rows = db
    .prepare(
      `SELECT seat, model, effort, kind, difficulty,
              SUM(CASE WHEN result IN ${PASSED} THEN 1 ELSE 0 END) AS passed,
              SUM(CASE WHEN result IN ${FAILED} THEN 1 ELSE 0 END) AS failed
         FROM run_outcomes GROUP BY seat, model, effort, kind, difficulty`,
    )
    .all() as { seat: string; model: string | null; effort: string | null; kind: string | null; difficulty: string | null; passed: number; failed: number }[];
  return rows
    .filter((r) => isSeatId(r.seat))
    .map((r) => ({
      seat: r.seat as SeatId,
      model: r.model,
      effort: isEffort(r.effort) ? r.effort : null,
      kind: isTaskKind(r.kind) ? r.kind : null,
      difficulty: isDifficulty(r.difficulty) ? r.difficulty : null,
      passed: r.passed,
      failed: r.failed,
    }));
}

/** How each seat, model and effort did, per kind of task (Settings → Routing). */
export function routingStats(db: Database): { stats: RoutingStat[]; total: number } {
  const rows = db
    .prepare(
      `SELECT seat, model, effort, kind,
              SUM(CASE WHEN result IN ${PASSED} OR result IN ${FAILED} THEN 1 ELSE 0 END) AS runs,
              SUM(CASE WHEN result IN ${PASSED} THEN 1 ELSE 0 END) AS passed,
              AVG(CASE WHEN input_tokens IS NOT NULL OR output_tokens IS NOT NULL THEN COALESCE(input_tokens, 0) + COALESCE(output_tokens, 0) END) AS tokens,
              AVG(duration_ms) AS duration
         FROM run_outcomes GROUP BY seat, model, effort, kind
         HAVING runs > 0
         ORDER BY runs DESC, seat, model, effort, kind`,
    )
    .all() as { seat: string; model: string | null; effort: string | null; kind: string | null; runs: number; passed: number; tokens: number | null; duration: number | null }[];
  const stats = rows
    .filter((r) => isSeatId(r.seat))
    .map((r) => ({
      seat: r.seat as SeatId,
      model: r.model,
      effort: isEffort(r.effort) ? r.effort : null,
      kind: isTaskKind(r.kind) ? r.kind : null,
      runs: r.runs,
      passed: r.passed,
      avgTokens: r.tokens === null ? null : Math.round(r.tokens),
      avgDurationMs: r.duration === null ? null : Math.round(r.duration),
    }));
  const total = (db.prepare("SELECT COUNT(*) AS n FROM run_outcomes").get() as { n: number }).n;
  return { stats, total };
}

/** A seat's pass rate over judged runs, for the seat cards. null = no judged runs yet. */
export function seatPassRates(db: Database): Record<SeatId, { runs: number; passed: number } | null> {
  const out = Object.fromEntries(SEAT_IDS.map((s) => [s, null])) as Record<SeatId, { runs: number; passed: number } | null>;
  const rows = db
    .prepare(
      `SELECT seat, SUM(CASE WHEN result IN ${PASSED} THEN 1 ELSE 0 END) AS passed,
              SUM(CASE WHEN result IN ${PASSED} OR result IN ${FAILED} THEN 1 ELSE 0 END) AS runs
         FROM run_outcomes GROUP BY seat`,
    )
    .all() as { seat: string; passed: number; runs: number }[];
  for (const r of rows) if (isSeatId(r.seat) && r.runs > 0) out[r.seat] = { runs: r.runs, passed: r.passed };
  return out;
}

/** One exported row: the columns, with the names the docs use. */
export type OutcomeExport = {
  run_id: number;
  task_id: number;
  table_id: number;
  created_at: string;
  updated_at: string;
  seat: string;
  model: string | null;
  effort: string | null;
  kind: string | null;
  difficulty: string | null;
  round: number;
  result: OutcomeResult;
  passed: boolean | null;
  routing_mode: string | null;
  chair_seat: string | null;
  check_model: string | null;
  command_passed: boolean | null;
  problems: number;
  duration_ms: number | null;
  turns: number | null;
  input_tokens: number | null;
  output_tokens: number | null;
  cached_tokens: number | null;
  reasoning_tokens: number | null;
  cost_usd: number | null;
  files_changed: number | null;
  lines_added: number | null;
  lines_removed: number | null;
  title: string;
  details: string;
};

/** Every row, oldest first, as JSON Lines. `withText` false leaves out the task's title and details. */
export function exportOutcomes(db: Database, opts: { withText?: boolean } = {}): string {
  const rows = db.prepare("SELECT * FROM run_outcomes ORDER BY id").all() as (Omit<OutcomeExport, "passed" | "command_passed"> & { command_passed: number | null })[];
  return rows
    .map((r) => {
      const passed = r.result === "pass" || r.result === "user_approved" ? true : r.result === "limit" ? null : false;
      const row: OutcomeExport = {
        run_id: r.run_id,
        task_id: r.task_id,
        table_id: r.table_id,
        created_at: r.created_at,
        updated_at: r.updated_at,
        seat: r.seat,
        model: r.model,
        effort: r.effort,
        kind: r.kind,
        difficulty: r.difficulty,
        round: r.round,
        result: r.result,
        passed,
        routing_mode: r.routing_mode,
        chair_seat: r.chair_seat,
        check_model: r.check_model,
        command_passed: r.command_passed === null ? null : r.command_passed === 1,
        problems: r.problems,
        duration_ms: r.duration_ms,
        turns: r.turns,
        input_tokens: r.input_tokens,
        output_tokens: r.output_tokens,
        cached_tokens: r.cached_tokens,
        reasoning_tokens: r.reasoning_tokens,
        cost_usd: r.cost_usd,
        files_changed: r.files_changed,
        lines_added: r.lines_added,
        lines_removed: r.lines_removed,
        title: opts.withText === false ? "" : r.title,
        details: opts.withText === false ? "" : r.details,
      };
      return JSON.stringify(row);
    })
    .join("\n");
}
