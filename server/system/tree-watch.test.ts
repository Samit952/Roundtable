import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { exists, leftBehind, listProcesses } from "./processes.js";
import { Family, isMember, parseLook, startedByMember, watchFamily } from "./tree-watch.js";

const T = 1_800_000_000_000;
const seen = (pid: number, parent: number, at: number | null) => ({ pid, parent, startedAt: at === null ? null : T + at });

describe("who started whom", () => {
  it("is kept after the ones between are gone", () => {
    const f = new Family(100, T, T + 100);
    f.look([seen(100, 9, 20), seen(110, 100, 300), seen(111, 110, 600), seen(50, 9, -5_000), seen(51, 50, 700)], T + 2_000);
    f.look([seen(100, 9, 20), seen(120, 111, 1_900), seen(51, 50, 700)], T + 4_000);
    expect(f.known(T + 6_000)).toEqual([
      { pid: 100, startedAt: T + 20, from: T + 20, to: T + 6_000 },
      { pid: 110, startedAt: T + 300, from: T + 300, to: T + 4_000 },
      { pid: 111, startedAt: T + 600, from: T + 600, to: T + 4_000 },
      { pid: 120, startedAt: T + 1_900, from: T + 1_900, to: T + 6_000 },
    ]);
  });

  it("isn't mixed up by a number that is used again", () => {
    const f = new Family(100, T, T + 100);
    f.look([seen(100, 9, 20), seen(110, 100, 300)], T + 2_000);
    // 110 is another program now, with a child of its own.
    f.look([seen(100, 9, 20), seen(110, 9, 7_000), seen(130, 110, 9_000)], T + 10_000);
    const known = f.known(T + 12_000);
    expect(known.map((k) => k.pid)).toEqual([100, 110]);
    // What the first 110 started is the command's, and nothing of the second.
    expect(startedByMember(known, seen(131, 110, 5_000), undefined)).toBe(true);
    expect(startedByMember(known, seen(131, 110, 5_000), seen(110, 9, 7_000))).toBe(true);
    expect(startedByMember(known, seen(131, 110, 9_000), seen(110, 9, 7_000))).toBe(false);
    expect(startedByMember(known, seen(131, 110, 9_000), undefined)).toBe(false);
    expect(startedByMember(known, seen(131, 110, null), undefined)).toBe(false);
    expect([seen(110, 100, 300), seen(110, 9, 7_000), seen(110, 9, null)].map((x) => isMember(known, x))).toEqual([true, false, false]);
  });

  it("isn't mixed up when the command itself ended before the first look", () => {
    const f = new Family(100, T, T + 100);
    f.look([seen(100, 9, 5_000), seen(120, 100, 2_000), seen(130, 100, 7_000)], T + 8_000);
    expect(f.known(T + 9_000).map((k) => k.pid)).toEqual([100, 120]);
  });

  it("isn't taken from a number that was another program's before", () => {
    const f = new Family(100, T, T + 100);
    f.look([seen(100, 9, -60_000), seen(110, 100, -50_000), seen(111, 100, null)], T + 2_000);
    expect(f.known(T + 3_000).map((k) => k.pid)).toEqual([100]);
  });

  it("is read from Windows' numbers and from ps", () => {
    expect(parseLook("4 0 1798649722360;912 4 1798649725001;\r")).toEqual([{ pid: 4, parent: 0, startedAt: 1_798_649_722_360 }, { pid: 912, parent: 4, startedAt: 1_798_649_725_001 }]);
    expect(parseLook("   12     1 Tue Dec 29 09:48:01 2026;")).toEqual([{ pid: 12, parent: 1, startedAt: new Date(2026, 11, 29, 9, 48, 1).getTime() }]);
    expect(parseLook("")).toEqual([]);
  });
});

describe("a command that leaves a server of its own", () => {
  // Off Windows this is the way a Mac does it.
  it("is followed while it runs, so the server is known for its own afterwards", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "rt tree "));
    const file = path.join(root, "server.pid");
    writeFileSync(
      path.join(root, "runner.mjs"),
      `import { spawn } from "node:child_process"; import { writeFileSync } from "node:fs";
const s = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)", "server"], { stdio: "ignore", detached: true });
s.unref(); writeFileSync(${JSON.stringify(file)}, String(s.pid)); setTimeout(() => {}, ${process.platform === "win32" ? 15000 : 4500});`,
    );
    writeFileSync(path.join(root, "npm.mjs"), `import { spawnSync } from "node:child_process"; spawnSync(process.execPath, [${JSON.stringify(path.join(root, "runner.mjs"))}]);`);
    const from = Date.now();
    const mine = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
    const command = spawn(process.execPath, [path.join(root, "npm.mjs")], { stdio: "ignore" });
    const family = watchFamily(command.pid, from, 2000, process.platform === "win32" ? "win32" : "darwin");
    await new Promise((r) => command.once("exit", r));
    const known = family();
    const server = Number(readFileSync(file, "utf8"));
    try {
      expect(exists(server)).toBe(true);
      const o = { pid: command.pid as number, from, to: Date.now(), folder: "/nowhere" };
      const list = (await listProcesses()) ?? [];
      expect(leftBehind(list, o).map((p) => p.pid)).not.toContain(server);
      const left = leftBehind(list, { ...o, known }).map((p) => p.pid);
      expect(left).toContain(server);
      expect(left).not.toContain(mine.pid);
    } finally {
      mine.kill("SIGKILL");
      process.kill(server, "SIGKILL");
      rmSync(root, { recursive: true, force: true });
    }
  });
});
