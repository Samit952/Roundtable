import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { exists, leftBehind } from "../system/processes.js";
import { runCheckCommand } from "./check-command.js";
import { Going, type GoingProgram } from "./going.js";

let dir: string;
const started: ChildProcess[] = [];
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "rt going "));
});
afterEach(() => {
  for (const p of started.splice(0)) p.kill("SIGKILL");
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
});
const file = () => path.join(dir, "checks-going.json");

describe("a check that still goes on after Roundtable was killed", () => {
  it("is ended at the next start, and no other program is", async () => {
    // Started like a check command, by a Roundtable that is gone.
    const program = (mark: string) => {
      const p = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore", detached: true, env: { ...process.env, ROUNDTABLE_RUN: mark } });
      started.push(p);
      return p.pid as number;
    };
    const [old, other] = [program("check a"), program("check b")];
    new Going(dir).note({ pid: old, from: Date.now(), folder: dir, mark: "check a" });
    new Going(dir).endOld();
    for (let i = 0; i < 100 && exists(old); i++) await new Promise((r) => setTimeout(r, 50));
    expect([old, other].map(exists)).toEqual([false, true]);
    expect(existsSync(file())).toBe(false);
  });

  it("is found on Windows by its cmd.exe, whose number may be another program's later", () => {
    const from = Date.now() - 600_000;
    new Going(dir).note({ pid: 400, from, folder: dir, mark: "check a" });
    let asked: Parameters<typeof leftBehind>[1] | undefined;
    new Going(dir).endOld(([o]) => (asked = o));
    const row = (pid: number, parent: number, after: number) => ({ pid, parent, startedAt: from + after, command: `"node.exe" ${pid}` });
    // npm below the cmd.exe that is gone, its test, and a program of yours whose starter got the number 400.
    const list = [row(410, 400, 200), row(420, 410, 90_000), row(500, 400, 300_000)];
    expect(leftBehind(list, asked!).map((p) => p.pid)).toEqual([410, 420]);
  });

  it("is noted only while the command runs, and nothing from before a restart of the computer counts", async () => {
    const going = new Going(dir);
    const seen: GoingProgram[] = [];
    const note = (p: GoingProgram) => (seen.push(p), going.note(p));
    writeFileSync(path.join(dir, "see.mjs"), `import fs from "node:fs"; process.exit(fs.existsSync(${JSON.stringify(file())}) ? 0 : 1);`);
    // The note comes a moment after the start.
    expect(await runCheckCommand(`"${process.execPath}" -e "setTimeout(() => {}, 300)" && "${process.execPath}" see.mjs`, dir, { timeoutMs: 30_000, going: note })).toMatchObject({ passed: true });
    expect(seen).toMatchObject([{ folder: dir }]);
    expect(existsSync(file())).toBe(false);

    going.note({ pid: 400, from: 1_000, folder: dir, mark: "check a" });
    let asked = 0;
    new Going(dir).endOld((list) => (asked = list.length));
    expect(asked).toBe(0);
  });
});
