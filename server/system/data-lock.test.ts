import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo, type Server } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { openDb } from "../db/index.js";
import { createRun, getRun } from "../db/runs.js";
import { createTable } from "../db/tables.js";
import { createTask, getTask } from "../db/tasks.js";
import { packageRoot } from "../paths.js";
import { LOCK_FILE, lockDataDir } from "./data-lock.js";

const root = mkdtempSync(path.join(tmpdir(), "rt lock "));
const started: ChildProcess[] = [];
/** Ends a program and waits until it has: Windows deletes no file that one still has open. */
async function end(c: ChildProcess): Promise<void> {
  c.kill("SIGKILL");
  if (c.exitCode === null && c.signalCode === null) await new Promise((r) => c.once("exit", r));
}
afterAll(async () => {
  await Promise.all(started.map(end));
  rmSync(root, { recursive: true, force: true, maxRetries: 5 });
});

describe("the lock on a data folder", () => {
  it("lets one in at a time, and the next one once it is released", () => {
    const dir = path.join(root, "one");
    const first = lockDataDir(dir, 50);
    expect(first).not.toBeNull();
    expect(lockDataDir(dir, 50)).toBeNull();
    const elsewhere = lockDataDir(path.join(root, "two"), 50);
    expect(elsewhere).not.toBeNull();
    elsewhere?.release();
    first?.release();
    const again = lockDataDir(dir, 50);
    expect(again).not.toBeNull();
    again?.release();
  });

  it("isn't stopped by a broken lock file", () => {
    const dir = path.join(root, "one");
    writeFileSync(path.join(dir, LOCK_FILE), "not a database, but long enough to look at. ".repeat(40));
    const lock = lockDataDir(dir, 50);
    expect(lock).not.toBeNull();
    expect(lockDataDir(dir, 50)).toBeNull();
    lock?.release();
  });
});

describe("starting Roundtable twice", () => {
  const data = path.join(root, "data dir");
  const program = path.join(packageRoot, "server", "index.ts");
  let port = 0;
  let task = 0;
  let run = 0;
  let other: Server | null = null;

  async function freePort(): Promise<number> {
    const s = createServer();
    await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
    const p = (s.address() as AddressInfo).port;
    await new Promise((r) => s.close(r));
    return p;
  }

  /** Starts the real server. Resolves once it listens or has ended. */
  function start(onPort: number): Promise<{ child: ChildProcess; code: number | null; out: string }> {
    const env = { ...process.env, ROUNDTABLE_DATA_DIR: data, ROUNDTABLE_PORT: String(onPort), ROUNDTABLE_NO_OPEN: "1", ROUNDTABLE_DEV: "", ROUNDTABLE_DEMO: "" };
    const child = spawn(process.execPath, ["--import", "tsx", program], { cwd: packageRoot, env, stdio: ["ignore", "pipe", "pipe"] });
    started.push(child);
    let out = "";
    return new Promise((resolve) => {
      const take = (d: Buffer) => {
        out += String(d);
        if (out.includes("Database: ")) resolve({ child, code: null, out });
      };
      child.stdout.on("data", take);
      child.stderr.on("data", take);
      child.on("close", (code) => resolve({ child, code, out }));
    });
  }

  const now = () => {
    const db = openDb(path.join(data, "roundtable.db"));
    const seen = { task: getTask(db, task)?.state, run: getRun(db, run)?.status };
    db.close();
    return seen;
  };

  beforeAll(async () => {
    port = await freePort();
    const first = await start(port);
    expect(first.code, first.out).toBeNull();
    // Work that is going on in the first copy.
    const db = openDb(path.join(data, "roundtable.db"));
    const tableId = createTable(db, { root: path.join(root, "nowhere"), githubRepo: null, baseBranch: "main" }, "Site").table.id;
    task = createTask(db, { tableId, title: "Work", details: "", seat: "claude", acceptance: [], dependsOn: [] }).id;
    db.prepare("UPDATE tasks SET state = 'working' WHERE id = ?").run(task);
    run = createRun(db, { taskId: task, seat: "claude", round: 1 }).id;
    db.close();
  });
  afterEach(() => {
    other?.close();
    other = null;
  });

  it("stops the second copy before it changes anything, on the same port and on another", async () => {
    for (const p of [port, await freePort()]) {
      const second = await start(p);
      expect(second.code).toBe(1);
      expect(second.out).toContain("Roundtable is already running with this data folder");
      expect(now()).toEqual({ task: "working", run: "running" });
    }
  });

  it("starts again after a crash, but changes nothing while another program has the port", async () => {
    await end(started[0] as ChildProcess);

    const taken = await freePort();
    other = createServer();
    await new Promise<void>((r) => other?.listen(taken, "127.0.0.1", r));
    const blocked = await start(taken);
    expect(blocked.code).toBe(1);
    expect(blocked.out).toContain(`Port ${taken} is already in use by another program`);
    expect(now()).toEqual({ task: "working", run: "running" });

    const next = await start(port);
    expect(next.code, next.out).toBeNull();
    // What the crash cut off is cleaned up as before.
    expect(now()).toEqual({ task: "failed", run: "interrupted" });
  });
});
