import BetterSqlite3 from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { migrationsDir } from "../paths.js";
import { openDb } from "./index.js";
import { loadMigrations, migrate } from "./migrate.js";
import { exportOutcomes, outcomeCounts, recordOutcome, recordTaskVerdict, routingStats, seatPassRates } from "./outcomes.js";
import { createRun, endRun, setRunStats } from "./runs.js";
import { createTable } from "./tables.js";
import { createTask, deleteTask } from "./tasks.js";
import { parseNumstat } from "../git/worktrees.js";

function setup() {
  const db = openDb(":memory:");
  const tableId = createTable(db, { root: "C:/repos/demo", githubRepo: null, baseBranch: "main" }, "Demo").table.id;
  const task = createTask(db, {
    tableId,
    title: "Fix the login crash",
    details: "It throws on empty input. API_KEY=sk-live-abcdef1234567890 is in the env.",
    seat: "codex",
    acceptance: ["No crash on empty input"],
    dependsOn: [],
  });
  const run = createRun(db, { taskId: task.id, seat: "codex", round: 1, model: "gpt-6-luna", effort: "low", routeWhy: "test" });
  setRunStats(db, run.id, { usage: { input: 1200, output: 300, cached: 800, reasoning: 50, costUsd: null }, turns: 3, durationMs: 42_000, linesAdded: 12, linesRemoved: 4 });
  endRun(db, run.id, { status: "finished", exitCode: 0 });
  return { db, tableId, task, run };
}

describe("run outcomes", () => {
  it("gives a run a number of its own after a newer one was deleted", () => {
    const { db, tableId, run, task } = setup();
    recordOutcome(db, run.id, "pass");
    deleteTask(db, task.id);
    const other = createTask(db, { tableId, title: "Next", details: "", seat: "claude", acceptance: [], dependsOn: [] });
    const next = createRun(db, { taskId: other.id, seat: "claude", round: 1 });
    expect(next.id).toBeGreaterThan(run.id);
    expect(recordOutcome(db, next.id, "fail_run")).toBe(true);
    expect(seatPassRates(db)).toMatchObject({ codex: { runs: 1, passed: 1 }, claude: { runs: 1, passed: 0 } });
  });

  it("records what a run ran on, what it used and how it went, with secrets hidden", () => {
    const { db, run } = setup();
    expect(recordOutcome(db, run.id, "fail_check", { commandPassed: true, problems: 2 })).toBe(true);
    const rows = exportOutcomes(db).trim().split("\n").map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      run_id: run.id,
      seat: "codex",
      model: "gpt-6-luna",
      effort: "low",
      // The task had no kind or difficulty: the same guess the router uses.
      kind: "bugfix",
      difficulty: "medium",
      result: "fail_check",
      passed: false,
      command_passed: true,
      problems: 2,
      routing_mode: "balanced",
      chair_seat: "claude",
      duration_ms: 42_000,
      turns: 3,
      input_tokens: 1200,
      output_tokens: 300,
      cached_tokens: 800,
      reasoning_tokens: 50,
      lines_added: 12,
      lines_removed: 4,
      title: "Fix the login crash",
    });
    expect(String(rows[0]?.details)).not.toContain("sk-live-abcdef1234567890");
    expect(String(rows[0]?.details)).toContain("[hidden]");
  });

  it("lets your verdict replace the Chair's, and never lets a weaker result overwrite a stronger one", () => {
    const { db, run, task } = setup();
    recordOutcome(db, run.id, "pass");
    expect(recordOutcome(db, run.id, "fail_run")).toBe(false);
    expect(recordTaskVerdict(db, task.id, "user_rejected")).toBe(true);
    expect(recordOutcome(db, run.id, "pass")).toBe(false);
    const row = JSON.parse(exportOutcomes(db).trim()) as { result: string; passed: boolean };
    expect(row).toMatchObject({ result: "user_rejected", passed: false });
  });

  it("counts passes and fails for the router, leaving out runs that hit a limit", () => {
    const { db, run, task } = setup();
    recordOutcome(db, run.id, "pass");
    const second = createRun(db, { taskId: task.id, seat: "codex", round: 2, model: "gpt-6-luna", effort: "low" });
    recordOutcome(db, second.id, "limit");
    const third = createRun(db, { taskId: task.id, seat: "codex", round: 3, model: "gpt-6-luna", effort: "low" });
    recordOutcome(db, third.id, "fail_check");
    expect(outcomeCounts(db)).toEqual([{ seat: "codex", model: "gpt-6-luna", effort: "low", kind: "bugfix", difficulty: "medium", passed: 1, failed: 1 }]);
    expect(seatPassRates(db).codex).toEqual({ runs: 2, passed: 1 });
    expect(seatPassRates(db).claude).toBeNull();
    const { stats, total } = routingStats(db);
    expect(total).toBe(3);
    expect(stats).toEqual([{ seat: "codex", model: "gpt-6-luna", effort: "low", kind: "bugfix", runs: 2, passed: 1, avgTokens: 1500, avgDurationMs: expect.any(Number) }]);
    // A limit counts for nothing, so it exports with no verdict.
    const exported = exportOutcomes(db).trim().split("\n").map((l) => JSON.parse(l) as { result: string; passed: boolean | null });
    expect(exported.find((r) => r.result === "limit")?.passed).toBeNull();
  });

  it("exports without the task's words when asked", () => {
    const { db, run } = setup();
    recordOutcome(db, run.id, "pass");
    const row = JSON.parse(exportOutcomes(db, { withText: false }).trim()) as Record<string, unknown>;
    expect(row.title).toBe("");
    expect(row.details).toBe("");
    expect(row.seat).toBe("codex");
  });

  it("keeps the record after the task is deleted", () => {
    const { db, run, task } = setup();
    recordOutcome(db, run.id, "pass");
    db.prepare("DELETE FROM runs WHERE task_id = ?").run(task.id);
    db.prepare("DELETE FROM tasks WHERE id = ?").run(task.id);
    expect(outcomeCounts(db)).toHaveLength(1);
  });

  it("does nothing for a run that doesn't exist", () => {
    const { db } = setup();
    expect(recordOutcome(db, 999, "pass")).toBe(false);
    expect(exportOutcomes(db)).toBe("");
  });
});

describe("migration 010", () => {
  it("gives every seat Auto model and effort, and every table Balanced routing", () => {
    const { db, tableId } = setup();
    const seats = db.prepare("SELECT seat, model, effort FROM seats WHERE table_id = ?").all(tableId) as { model: string; effort: string }[];
    expect(seats.length).toBeGreaterThan(0);
    for (const s of seats) expect(s).toMatchObject({ model: "auto", effort: "auto" });
    expect(db.prepare("SELECT routing_mode FROM tables WHERE id = ?").get(tableId)).toEqual({ routing_mode: "balanced" });
  });

  it("moves an Antigravity Chair back to Claude Code, and keeps a Codex Chair", () => {
    const db = new BetterSqlite3(":memory:");
    const all = loadMigrations(migrationsDir);
    migrate(db, all.filter((m) => m.version <= 9));
    db.prepare("INSERT INTO tables (id, name, path, chair_seat, plan_model, check_model) VALUES (1, 'A', 'C:/a', 'agy', 'opus', 'opus')").run();
    db.prepare("INSERT INTO tables (id, name, path, chair_seat, plan_model, check_model) VALUES (2, 'B', 'C:/b', 'codex', 'gpt-6.1-terra', 'gpt-6.2-sol')").run();
    expect(migrate(db, all)).toContain(10);
    expect(db.prepare("SELECT id, chair_seat, plan_model, check_model FROM tables ORDER BY id").all()).toEqual([
      { id: 1, chair_seat: "claude", plan_model: "haiku", check_model: "sonnet" },
      { id: 2, chair_seat: "codex", plan_model: "gpt-6.1-terra", check_model: "gpt-6.2-sol" },
    ]);
    db.close();
  });
});

describe("counting changed lines", () => {
  it("adds up git's numstat, skipping binary files", () => {
    expect(parseNumstat("3\t1\tsrc/a.ts\n10\t0\tREADME.md\n-\t-\tlogo.png\n")).toEqual({ added: 13, removed: 1 });
    expect(parseNumstat("1\t2\twin.ts\r\n")).toEqual({ added: 1, removed: 2 });
    expect(parseNumstat("")).toEqual({ added: 0, removed: 0 });
  });
});
