import { writeFileSync, mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runCheckCommand, runShell } from "../chair/check-command.js";
import { claudeChairCall } from "../chair/runner.js";
import { awakeTimeout } from "./awake.js";
import { runProgram } from "./which.js";

const HOUR = 3_600_000;

describe("a time limit", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("counts only the time the computer is awake", () => {
    const end = vi.fn();
    const t = awakeTimeout(60_000, end);
    vi.advanceTimersByTime(30_000);
    expect(t.slept()).toBe(false);
    // The lid is closed: the clock goes on, and the timer comes late.
    vi.setSystemTime(Date.now() + 8 * HOUR);
    expect(t.slept()).toBe(true);
    vi.advanceTimersByTime(20_000);
    expect(end).not.toHaveBeenCalled();
    vi.advanceTimersByTime(15_000);
    expect(end).toHaveBeenCalledTimes(1);
    expect(t.slept()).toBe(true);
  });

  it("ends on time when nothing slept, and not at all once cleared", () => {
    const end = vi.fn();
    awakeTimeout(12_000, end);
    vi.advanceTimersByTime(11_900);
    expect(end).not.toHaveBeenCalled();
    vi.advanceTimersByTime(200);
    expect(end).toHaveBeenCalledTimes(1);
    const t = awakeTimeout(12_000, end);
    vi.advanceTimersByTime(6_000);
    t.clear();
    vi.advanceTimersByTime(60_000);
    expect(end).toHaveBeenCalledTimes(1);
  });
});

/** The clock jumps ahead while `work` goes on, as after a sleep. */
async function throughSleep<T>(work: () => Promise<T>): Promise<T> {
  const real = Date.now;
  let jump = 0;
  const clock = vi.spyOn(Date, "now").mockImplementation(() => real() + jump);
  const timer = setTimeout(() => (jump = 8 * HOUR), 100);
  try {
    return await work();
  } finally {
    clearTimeout(timer);
    clock.mockRestore();
  }
}

describe("a sleep in the middle", () => {
  const node = JSON.stringify(process.execPath);

  it("doesn't end a command, and is reported when the command fails", async () => {
    const ok = await throughSleep(() => runShell(`${node} -e "setTimeout(()=>{}, 400)"`, process.cwd(), { timeoutMs: 20_000 }));
    expect(ok).toMatchObject({ passed: true, timedOut: false, slept: true });
    const program = await throughSleep(() => runProgram(process.execPath, ["-e", "setTimeout(()=>process.exit(3), 400)"], { timeoutMs: 20_000 }));
    expect(program).toMatchObject({ code: 3, timedOut: false, slept: true });
  });

  it("runs a check command that failed once more", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "rt awake "));
    try {
      writeFileSync(path.join(dir, "check.mjs"), `import fs from "node:fs"; if (!fs.existsSync("again")) { fs.writeFileSync("again", ""); setTimeout(() => process.exit(1), 400); }`);
      const again = vi.fn();
      expect(await throughSleep(() => runCheckCommand(`${node} check.mjs`, dir, { timeoutMs: 20_000, onAgain: again }))).toMatchObject({ passed: true });
      expect(again).toHaveBeenCalledTimes(1);
      rmSync(path.join(dir, "again"));
      expect(await runCheckCommand(`${node} check.mjs`, dir, { timeoutMs: 20_000 })).toMatchObject({ passed: false });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("asks the Chair once more when its answer got lost", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "rt awake "));
    try {
      const mark = path.join(dir, "asked");
      const file = path.join(dir, "chair.mjs");
      writeFileSync(file, `import fs from "node:fs"; const first = !fs.existsSync(${JSON.stringify(mark)}); fs.appendFileSync(${JSON.stringify(mark)}, "x");
if (first) setTimeout(() => { console.error("connection lost"); process.exit(1); }, 400);
else console.log(JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "hello" }));`);
      const ask = claudeChairCall(() => ({ file: process.execPath, prefixArgs: [file] }));
      const call = { input: "hi", model: "sonnet", cwd: dir, timeoutMs: 20_000 };
      expect(await throughSleep(() => ask(call))).toEqual({ ok: true, text: "hello" });
      rmSync(mark);
      // Without a sleep, a failed answer is final.
      expect(await ask(call)).toMatchObject({ ok: false });
      expect(existsSync(mark)).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
