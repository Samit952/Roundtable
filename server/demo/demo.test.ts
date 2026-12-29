// Demo mode (Step 14): a fresh demo folder, the seeded table, the fake Chair's
// answers, and a real run of the demo seat in each program's output format.
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { SEAT_IDS, type SeatId } from "../../shared/types.js";
import { readCheckAnswer, readFillAnswer, readPlanAnswer } from "../chair/schemas.js";
import { listChecks } from "../db/checks.js";
import { openDb } from "../db/index.js";
import { getRun, listRunEvents, listRuns } from "../db/runs.js";
import { getTable } from "../db/tables.js";
import { getTask, listTasks, updateTask } from "../db/tasks.js";
import { EventBus } from "../events.js";
import { RunManager } from "../runs/manager.js";
import { LimitService } from "../usage/limits.js";
import { claudeUsage } from "../usage/readings.js";
import { UsageService } from "../usage/service.js";
import { DEMO_TABLE, demoAgyUsage, demoChairCall, demoChecks, demoSeat, isDemo, resetDemo, seedDemo } from "./demo.js";

vi.setConfig({ testTimeout: 30_000 });

const root = mkdtempSync(path.join(tmpdir(), "rt demo "));
const dir = path.join(root, "demo");
const savedStep = process.env.ROUNDTABLE_DEMO_STEP_MS;

beforeAll(() => {
  process.env.ROUNDTABLE_DEMO_STEP_MS = "10";
});
afterAll(() => {
  if (savedStep === undefined) delete process.env.ROUNDTABLE_DEMO_STEP_MS;
  else process.env.ROUNDTABLE_DEMO_STEP_MS = savedStep;
  rmSync(root, { recursive: true, force: true });
});

describe("demo mode", () => {
  it("turns on with --demo or ROUNDTABLE_DEMO=1", () => {
    expect(isDemo(["node", "index.js", "--demo"], {})).toBe(true);
    expect(isDemo(["node", "index.js"], { ROUNDTABLE_DEMO: "1" })).toBe(true);
    expect(isDemo(["node", "index.js"], {})).toBe(false);
  });

  it("starts fresh each time and seeds tasks in every state", () => {
    const first = resetDemo(dir);
    const db1 = openDb(first.dbFile);
    seedDemo(db1, first.repo);
    db1.close();

    const files = resetDemo(dir);
    expect(existsSync(path.join(files.repo, ".git"))).toBe(true);
    const db = openDb(files.dbFile);
    const tableId = seedDemo(db, files.repo);
    expect(getTable(db, tableId)).toMatchObject({ name: DEMO_TABLE, githubRepo: null, chairSeat: "claude" });
    const tasks = listTasks(db, tableId);
    expect(tasks).toHaveLength(9); // not 18: the old database was removed
    // Working and Checking come by themselves once the queued ones start.
    expect(new Set(tasks.map((t) => t.state))).toEqual(new Set(["done", "review", "needs_you", "failed", "todo", "waiting_for_limit"]));
    expect(tasks.filter((t) => t.queued)).toHaveLength(3);
    // Its AI is out for a while, or the task would start at once.
    const bus = new EventBus();
    const limits = new LimitService(db, bus, new UsageService(db, bus, { readAgy: () => Promise.resolve(null), codexSessionsDir: null }), { intervalMs: 0 });
    const waiting = () => listTasks(db, tableId).filter((t) => t.state === "waiting_for_limit").length;
    limits.release();
    expect(waiting()).toBe(1);
    limits.release(new Date(Date.now() + 3_600_000));
    expect(waiting()).toBe(0);
    expect(tasks.at(-1)?.dependsOn).toHaveLength(1);
    // Each task has the rounds its state takes, with a check for each run that finished.
    const seen = tasks.map((t) => [t.state, t.round, listRuns(db, t.id).length, listChecks(db, t.id).map((c) => c.pass)]);
    expect(seen.filter(([state]) => state !== "todo" && state !== "waiting_for_limit")).toEqual([
      ["done", 1, 1, [true]],
      ["done", 1, 1, [true]],
      ["review", 1, 1, [true]],
      ["needs_you", 3, 3, [false, false, false]],
      ["failed", 1, 1, []],
    ]);
    const calls = listChecks(db, tasks.find((t) => t.state === "needs_you")?.id ?? 0);
    expect(calls.map((c) => c.sent)).toEqual([false, true, true]);
    expect(calls[0]?.problems).toHaveLength(1);
    db.close();
  });

  it("names the folder that is open somewhere, and speaks of another demo only for its database", () => {
    const busy = (part: string) => () =>
      resetDemo(path.join(root, "busy"), (file) => {
        if (path.basename(String(file)) === part) throw Object.assign(new Error("EBUSY"), { code: "EBUSY" });
      });
    expect(busy("roundtable.db")).toThrow(/already running in another window/);
    expect(busy("worktrees")).toThrow(`has ${path.join(root, "busy", "worktrees")} open. Close it, then start the demo again.`);
  });

  it("gives usage readings and passing setup checks", () => {
    expect(demoChecks().every((c) => c.status === "ok")).toBe(true);
    expect(JSON.parse(demoAgyUsage())).toHaveProperty("groups.pro.five_hour.remaining_fraction", 0.18);
  });

  it("answers the Chair's three kinds of prompt in the right shape", async () => {
    const plan = await demoChairCall({ input: "You are the Chair.\n\n# The goal\nAdd a contact page\n\n# The project\n...", model: "demo", cwd: root, timeoutMs: 5000 });
    expect(plan.ok && readPlanAnswer(plan.text, SEAT_IDS).ok).toBe(true);
    // Codex CLI is out of usage at first, and an AI that is marked so gets no task.
    const marked = await demoChairCall({ input: 'x\n\n# The goal\nAdd a contact page\n\n# Seats\n- "claude" (Claude Code). 0 runs today.\n- "codex" (Codex CLI). FULL (out of usage): never assign it.\n', model: "demo", cwd: root, timeoutMs: 5000 });
    expect(marked.ok && readPlanAnswer(marked.text, ["claude", "agy"]).ok).toBe(true);
    const fill = await demoChairCall({ input: '# The one-line tasks\n- #4: add a footer link (the user picked "codex"; keep it unless it can\'t do this at all)\n- #5: fix the typo\n\n# The project', model: "demo", cwd: root, timeoutMs: 5000 });
    expect(fill.ok && readFillAnswer(fill.text, SEAT_IDS, [4, 5]).ok).toBe(true);
    const check = await demoChairCall({ input: "You check its work.\n\n# What the branch changes\n...", model: "demo", cwd: root, timeoutMs: 5000 });
    expect(check.ok && readCheckAnswer(check.text).ok).toBe(true);
  });

  it("runs the demo seat in each program's format, through the real run manager", async () => {
    const files = resetDemo(dir);
    const db = openDb(files.dbFile);
    const tableId = seedDemo(db, files.repo);
    const runs = new RunManager(db, new EventBus(), {
      dataDir: dir,
      findClaude: demoSeat(files.seatScript, "claude"),
      findAgy: demoSeat(files.seatScript, "agy"),
      findCodex: demoSeat(files.seatScript, "codex"),
      publishDelayMs: 5,
    });
    try {
      const queued = listTasks(db, tableId).filter((t) => t.queued);
      const bySeat = new Map(queued.map((t) => [t.seat as SeatId, t.id]));
      for (const seat of ["claude", "agy", "codex"] as const) {
        const taskId = bySeat.get(seat);
        if (taskId === undefined) throw new Error(`no queued ${seat} task`);
        updateTask(db, taskId, { state: "todo" }); // the limit reset
        runs.start(taskId);
        await runs.whenDone(taskId);
        const run = getRun(db, listRuns(db, taskId)[0]?.id ?? 0);
        expect(run, seat).toMatchObject({ status: "finished", exitCode: 0, files: [{ status: "A", path: `notes/task-${taskId}.md` }] });
        expect(run?.sessionId, seat).toBeTruthy();
        expect(run?.note, seat).toContain(`notes/task-${taskId}.md`);
        expect(getTask(db, taskId)?.state, seat).toBe("needs_you");
        if (seat === "claude") {
          const limit = listRunEvents(db, run?.id ?? 0).find((e) => e.kind === "rate_limit");
          expect(limit && limit.kind === "rate_limit" ? claudeUsage(limit.info, "2026-01-01T00:00:00Z")?.weekly?.pct : null).toBe(77);
        }
        expect(readFileSync(path.join(run?.worktreePath ?? "", `notes/task-${taskId}.md`), "utf8")).toContain("demo change");
      }
    } finally {
      runs.shutdown();
      db.close();
    }
  });
});
