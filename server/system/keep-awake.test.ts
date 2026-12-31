import { spawn } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import { openDb } from "../db/index.js";
import { createTable } from "../db/tables.js";
import { createTask, updateTask } from "../db/tasks.js";
import { EventBus } from "../events.js";
import { KeepAwake, WINDOWS_SCRIPT, getKeepAwake, helperCommand } from "./keep-awake.js";

// A stand-in helper: waits until its input closes, like the Windows one.
const fakeHelper = { cmd: process.execPath, args: ["-e", "process.stdin.resume(); process.stdin.on('end', () => process.exit(0));"] };

describe("helperCommand", () => {
  it("runs a fixed PowerShell script on Windows, passed encoded", () => {
    const h = helperCommand("win32", { SystemRoot: "C:\\Windows" });
    expect(h?.cmd).toBe("C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe");
    const encoded = h?.args.at(-1) as string;
    expect(Buffer.from(encoded, "base64").toString("utf16le")).toBe(WINDOWS_SCRIPT);
    expect(WINDOWS_SCRIPT).toContain("SetThreadExecutionState([uint32]2147483649)"); // ES_CONTINUOUS | ES_SYSTEM_REQUIRED
  });

  it("uses caffeinate on a Mac and nothing elsewhere", () => {
    expect(helperCommand("darwin")?.cmd).toBe("caffeinate");
    expect(helperCommand("linux")).toBeNull();
  });
});

describe("KeepAwake", () => {
  const db = openDb(":memory:");
  const bus = new EventBus();
  const table = createTable(db, { root: process.cwd(), githubRepo: null, baseBranch: "main" }, "Power").table;
  const task = createTask(db, { tableId: table.id, title: "Busy", details: "", seat: "claude", acceptance: [], dependsOn: [] });
  let keep: KeepAwake | null = null;
  afterEach(() => keep?.stop());

  it("holds the computer awake only while a task is Working or Checking, and lets go after", () => {
    keep = new KeepAwake(db, bus, { helper: fakeHelper });
    keep.watch();
    expect(keep.status()).toEqual({ keepAwake: true, active: false, supported: true });
    updateTask(db, task.id, { state: "working" });
    bus.publish({ type: "tasks", tableId: table.id });
    expect(keep.status().active).toBe(true);
    updateTask(db, task.id, { state: "checking" });
    bus.publish({ type: "tasks", tableId: table.id });
    expect(keep.status().active).toBe(true);
    updateTask(db, task.id, { state: "review" });
    bus.publish({ type: "tasks", tableId: table.id });
    expect(keep.status().active).toBe(false);
  });

  it("can be turned off, and is on by default", () => {
    expect(getKeepAwake(db)).toBe(true);
    keep = new KeepAwake(db, bus, { helper: fakeHelper });
    updateTask(db, task.id, { state: "working" });
    keep.watch();
    expect(keep.status().active).toBe(true);
    expect(keep.setEnabled(false)).toEqual({ keepAwake: false, active: false, supported: true });
    expect(keep.setEnabled(true).active).toBe(true);
  });

  it("does nothing where the computer can't be kept awake", () => {
    keep = new KeepAwake(db, bus, { helper: null });
    keep.watch();
    expect(keep.status()).toMatchObject({ active: false, supported: false });
  });

  it("stops trying when the helper program can't stay, says so, and tries again when you ask", async () => {
    let starts = 0;
    const quits = { cmd: process.execPath, args: ["-e", ""] };
    keep = new KeepAwake(db, bus, { helper: quits, spawnHelper: (h) => (starts++, spawn(h.cmd, h.args, { stdio: ["pipe", "ignore", "ignore"] })) });
    updateTask(db, task.id, { state: "working" });
    keep.watch();
    for (let i = 0; i < 200 && !keep.status().failed; i++) {
      await new Promise((r) => setTimeout(r, 25));
      bus.publish({ type: "tasks", tableId: table.id });
    }
    for (let i = 0; i < 20; i++) bus.publish({ type: "tasks", tableId: table.id });
    expect(keep.status()).toEqual({ keepAwake: true, active: false, supported: true, failed: true });
    expect(starts).toBe(3);
    expect(keep.setEnabled(true).failed).toBeUndefined();
    expect(starts).toBe(4);
  });
});
