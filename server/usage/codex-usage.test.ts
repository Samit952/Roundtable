import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Database } from "better-sqlite3";
import { openDb } from "../db/index.js";
import { createRun, setRunSession } from "../db/runs.js";
import { createTable } from "../db/tables.js";
import { createTask } from "../db/tasks.js";
import { EventBus } from "../events.js";
import { codexSessionsDir, findCodexRollout, readCodexTokenLines } from "./codex-sessions.js";
import { codexUsage, toIso } from "./readings.js";
import { UsageService } from "./service.js";

const NOW = new Date("2026-12-12T21:00:00.000Z");
const THREAD = "019b1f2e-7c3a-7d41-9a5e-2f6c8b0d4e17";

/** A token_count line the way Codex writes it to a rollout file (codex-rs protocol TokenCountEvent). */
function tokenCount(primary: number, secondary: number | null, extra: Record<string, unknown> = {}): string {
  return JSON.stringify({
    timestamp: "2026-12-12T20:41:07.512Z",
    type: "event_msg",
    payload: {
      type: "token_count",
      info: { total_token_usage: { input_tokens: 51234, output_tokens: 1820 } },
      rate_limits: {
        limit_id: "codex",
        primary: { used_percent: primary, window_minutes: 300, resets_at: 1797116400 },
        secondary: secondary === null ? null : { used_percent: secondary, window_minutes: 10080, resets_at: 1797548400 },
        credits: { has_credits: false, unlimited: false, balance: null },
        plan_type: "plus",
        ...extra,
      },
    },
  });
}

describe("the Codex CLI's usage", () => {
  it("reads the 5-hour and weekly windows from the newest token_count line", () => {
    const u = codexUsage([tokenCount(5, 30), '{"type":"response_item","payload":{}}', tokenCount(12.5, 31)], NOW);
    expect(u).toMatchObject({ fiveHour: { pct: 12.5, reset: false }, weekly: { pct: 31, reset: false }, source: "Codex CLI's last run" });
    expect(u?.fiveHour?.resetsAt).toBe(toIso(1797116400));
    expect(u?.readAt).toBe("2026-12-12T20:41:07.512Z");
  });

  it("tells windows apart by length: the free plan's only window is weekly", () => {
    const line = JSON.stringify({ timestamp: "2026-12-12T20:00:00Z", type: "event_msg", payload: { type: "token_count", rate_limits: { primary: { used_percent: 40, window_minutes: 10080, resets_at: 1797548400 }, secondary: null } } });
    expect(codexUsage([line], NOW)).toMatchObject({ fiveHour: null, weekly: { pct: 40 } });
  });

  it("skips one model's own limits and lines with no limits (an API-key login)", () => {
    const model = tokenCount(90, 90, { limit_id: "codex_other_model" });
    const none = JSON.stringify({ timestamp: "2026-12-12T20:50:00Z", type: "event_msg", payload: { type: "token_count", info: null, rate_limits: null } });
    expect(codexUsage([tokenCount(7, 20), model, none, "not json"], NOW)).toMatchObject({ fiveHour: { pct: 7 }, weekly: { pct: 20 } });
    expect(codexUsage([none], NOW)).toBeNull();
  });
});

describe("Codex's session files", () => {
  let home: string;
  let sessions: string;
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "rt-codex-"));
    sessions = join(home, "sessions");
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));

  function rollout(day: string, thread: string, lines: string[]): string {
    const [y, m, d] = day.split("-") as [string, string, string];
    const dir = join(sessions, y, m, d);
    mkdirSync(dir, { recursive: true });
    const file = join(dir, `rollout-${day}T20-40-55-${thread}.jsonl`);
    writeFileSync(file, lines.join("\n") + "\n");
    return file;
  }

  it("lives under CODEX_HOME when it is set", () => {
    expect(codexSessionsDir({ CODEX_HOME: home })).toBe(sessions);
  });

  it("finds a thread's file in the day folders and reads only its token_count lines", () => {
    rollout("2026-12-11", "other-thread", [tokenCount(1, 1)]);
    const file = rollout("2026-12-12", THREAD, ['{"type":"session_meta","payload":{"cwd":"C:/x"}}', tokenCount(12, 31)]);
    expect(findCodexRollout(sessions, THREAD)).toBe(file);
    expect(findCodexRollout(sessions, "missing")).toBeNull();
    expect(findCodexRollout(sessions, "../escape")).toBeNull();
    expect(readCodexTokenLines(file)?.lines).toHaveLength(1);
  });

  describe("on the Seats & usage panel", () => {
    let db: Database;
    beforeEach(() => {
      db = openDb(":memory:");
    });
    afterEach(() => db.close());

    function codexRun(sessionId: string | null) {
      const tableId = createTable(db, { root: "C:/Code/Site", githubRepo: null, baseBranch: "main" }, "Site").table.id;
      const task = createTask(db, { tableId, title: "Fix it", details: "", seat: "codex", acceptance: [], dependsOn: [] });
      const run = createRun(db, { taskId: task.id, seat: "codex", round: 1 });
      if (sessionId) setRunSession(db, run.id, sessionId);
    }

    it("shows the newest Codex run's numbers", () => {
      rollout("2026-12-12", THREAD, [tokenCount(12, 31)]);
      codexRun(THREAD);
      const usage = new UsageService(db, new EventBus(), { readAgy: async () => null, codexSessionsDir: sessions });
      expect(usage.snapshot(NOW).seats.codex).toMatchObject({ fiveHour: { pct: 12 }, weekly: { pct: 31 } });
    });

    it("shows the newest reading when two sessions ran at once", () => {
      rollout("2026-12-12", THREAD, [tokenCount(100, 31)]);
      rollout("2026-12-12", "started-later", [tokenCount(40, 30).replace("20:41:07", "19:50:00")]);
      codexRun(THREAD);
      codexRun("started-later");
      const usage = new UsageService(db, new EventBus(), { readAgy: async () => null, codexSessionsDir: sessions });
      expect(usage.snapshot(NOW).seats.codex).toMatchObject({ fiveHour: { pct: 100 }, readAt: "2026-12-12T20:41:07.512Z" });
    });

    it("shows nothing before a Codex run, or with the reader off", () => {
      codexRun(null);
      expect(new UsageService(db, new EventBus(), { readAgy: async () => null, codexSessionsDir: sessions }).snapshot(NOW).seats.codex).toBeNull();
      rollout("2026-12-12", THREAD, [tokenCount(12, 31)]);
      codexRun(THREAD);
      expect(new UsageService(db, new EventBus(), { readAgy: async () => null, codexSessionsDir: null }).snapshot(NOW).seats.codex).toBeNull();
    });
  });
});
