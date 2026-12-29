// The Chair's own calls count toward its AI's usage: a fake claude that prints its usage line.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Database } from "better-sqlite3";
import { openDb } from "../db/index.js";
import { addChairCall } from "../db/usage.js";
import { createTable } from "../db/tables.js";
import { EventBus } from "../events.js";
import { LimitService } from "../usage/limits.js";
import { UsageService } from "../usage/service.js";
import { countedCall } from "./counted.js";
import { claudeChairCall, readClaudeJson } from "./runner.js";

const fake = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "seats", "fixtures", "fake-chair.mjs");
let db: Database;
let bus: EventBus;
let usage: UsageService;
let dir: string;

beforeEach(() => {
  db = openDb(":memory:");
  bus = new EventBus();
  usage = new UsageService(db, bus, { readAgy: async () => null, codexSessionsDir: null });
  dir = mkdtempSync(path.join(tmpdir(), "rt counted "));
});
afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

const resetsAt = Math.floor(Date.now() / 1000) + 7200;
const line = (used: number) => ({ status: "allowed", rateLimitType: "five_hour", unifiedWindows: { five_hour: { utilization: used, resetsAt, status: "allowed" } } });
const ask = (answers: unknown[]) => {
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "answers.json"), JSON.stringify(answers));
  const call = countedCall(db, bus, claudeChairCall(() => ({ file: process.execPath, prefixArgs: [fake, path.join(dir, "answers.json")] })));
  return () => call({ input: "Plan it", model: "haiku", cwd: dir, timeoutMs: 10_000 });
};

describe("the Chair's own usage", () => {
  it("fills the meter, counts for today, and can set off an alert", async () => {
    createTable(db, { root: "C:/Code/Site", githubRepo: null, baseBranch: "main" }, "Site");
    const limits = new LimitService(db, bus, usage, { intervalMs: 0 });
    limits.watch();
    const go = ask([{ result: "{}", rate_limit: line(0.2) }, { result: "{}", rate_limit: line(0.8) }]);
    expect(await go()).toMatchObject({ ok: true, text: "{}" });
    await go();
    limits.stop();
    const now = usage.snapshot();
    expect(now.chairToday).toEqual({ claude: 2, agy: 0, codex: 0 });
    expect(now.runsToday.claude).toBe(0);
    expect(now.seats.claude).toMatchObject({ fiveHour: { pct: 80 }, source: "Claude Code's last Chair call" });
    expect(limits.alerts().map((a) => [a.seat, a.level])).toEqual([["claude", 75]]);
    expect(JSON.parse(readFileSync(path.join(dir, "call-0.json"), "utf8"))).toMatchObject({ args: expect.arrayContaining(["--output-format", "stream-json", "--verbose"]) });
  });

  it("saves only the usage line, and nothing when the program isn't there", async () => {
    await ask([{ result: "the answer", is_error: true, rate_limit: line(0.5) }])();
    const missing = countedCall(db, bus, claudeChairCall(() => null));
    expect(await missing({ input: "x", model: "haiku", cwd: dir, timeoutMs: 1000 })).toMatchObject({ ok: false });
    const rows = db.prepare("SELECT seat, rate_limit FROM chair_calls").all() as { seat: string; rate_limit: string }[];
    expect(rows).toEqual([{ seat: "claude", rate_limit: JSON.stringify(line(0.5)) }]);
  });

  it("forgets calls that are too old to matter", () => {
    addChairCall(db, "codex", null, new Date(Date.now() - 60 * 86_400_000));
    addChairCall(db, "codex", null);
    expect(db.prepare("SELECT COUNT(*) AS n FROM chair_calls").get()).toEqual({ n: 1 });
  });
});

describe("reading Claude Code's answer", () => {
  const result = { type: "result", subtype: "success", is_error: false, result: "hi" };
  it("takes the result line of a stream, a single object or a list", () => {
    for (const out of [`{"type":"system"}\n${JSON.stringify(result)}\n`, JSON.stringify(result), JSON.stringify([{ type: "system" }, result])]) expect(readClaudeJson(out)).toEqual({ ok: true, text: "hi" });
    expect(readClaudeJson("oops")).toMatchObject({ ok: false, error: expect.stringMatching(/wasn't the JSON/) });
    expect(readClaudeJson('{"type":"system"}\n')).toMatchObject({ ok: false, error: expect.stringMatching(/no result/) });
  });
});

describe("a Chair model Claude Code refuses", () => {
  it("is left out, and the Chair is asked once more", async () => {
    const go = ask([{ result: "There's an issue with the selected model (haiku). It may not exist or you may not have access to it.", is_error: true }, { result: "the plan" }]);
    expect(await go()).toEqual({ ok: true, text: "the plan" });
    const args = (n: number) => (JSON.parse(readFileSync(path.join(dir, `call-${n}.json`), "utf8")) as { args: string[] }).args;
    expect(args(0)).toEqual(expect.arrayContaining(["--model", "haiku"]));
    expect(args(1)).not.toContain("--model");
  });

  it("isn't asked again for any other failure", async () => {
    const go = ask([{ result: "Connection error.", is_error: true }, { result: "the plan" }]);
    expect(await go()).toMatchObject({ ok: false });
    expect(existsSync(path.join(dir, "call-1.json"))).toBe(false);
  });
});
