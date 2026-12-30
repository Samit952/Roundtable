import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import BetterSqlite3 from "better-sqlite3";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CheckLoop } from "../chair/check.js";
import { EventBus } from "../events.js";
import { catchStrayErrors } from "../system/stray-errors.js";
import { world } from "../world.kit.js";
import { openDb } from "./index.js";
import { listRuns } from "./runs.js";
import { Saver, savingProblem } from "./saver.js";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

afterEach(() => vi.restoreAllMocks());

describe("Saver", () => {
  it("keeps what another program's lock holds up, in order, and says it once in plain words", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "rt saver "));
    const db = openDb(path.join(dir, "roundtable.db"));
    db.pragma("busy_timeout = 20");
    const other = new BetterSqlite3(path.join(dir, "roundtable.db"));
    const said: string[] = [];
    const saver = new Saver(db, (l) => said.push(l), 20);
    const write = (n: number) => saver.save(() => db.prepare("INSERT INTO settings (key, value) VALUES (?, ?)").run(`k${n}`, String(n)));
    other.exec("BEGIN IMMEDIATE");
    for (const n of [1, 2, 3]) write(n);
    // One that can never be saved is dropped and doesn't hold the rest up.
    saver.save(() => db.prepare("INSERT INTO nothing_here VALUES (1)").run());
    write(4);
    await sleep(80);
    expect(db.prepare("SELECT COUNT(*) AS n FROM settings WHERE key LIKE 'k%'").get()).toEqual({ n: 0 });
    expect(said).toEqual(["Another program is using Roundtable's database, so nothing can be saved. Close that program. It goes on by itself once saving works again."]);
    other.exec("ROLLBACK");
    await saver.idle();
    expect(db.prepare("SELECT value FROM settings WHERE key LIKE 'k%' ORDER BY rowid").all()).toEqual([1, 2, 3, 4].map((n) => ({ value: String(n) })));
    expect(said.at(-1)).toBe("Saving works again.");
    expect(db.pragma("busy_timeout", { simple: true })).toBe(20);
    other.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("knows a full disk from an ordinary mistake", () => {
    expect(savingProblem(Object.assign(new Error("x"), { code: "SQLITE_FULL" }))).toMatch(/disk is full/);
    expect(savingProblem(new Error("no such table"))).toBeNull();
    expect(savingProblem(null)).toBeNull();
  });
});

describe("a full disk while an AI works", () => {
  it("doesn't end the run: it goes on, and all of it is saved once there is room", async () => {
    const said = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const w = world();
    const id = w.task("Full").id;
    const go = path.join(w.root, "go");
    w.seat(`put("page.txt", "new"); while (!fs.existsSync(${JSON.stringify(go)})) await new Promise((r) => setTimeout(r, 20));
      for (let i = 0; i < 40; i++) console.log(JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "part " + i + " " + "x".repeat(3000) }] } }));`);
    w.starter.start(id);
    await vi.waitFor(() => expect(listRuns(w.db, id)[0]?.sessionId).toBe("s1"), { timeout: 60_000 });
    // From here on every write that needs room fails, as on a full disk.
    const pages = w.db.pragma("page_count", { simple: true }) as number;
    w.db.pragma(`max_page_count = ${pages}`);
    writeFileSync(go, "");
    const full = () => said.mock.calls.flat().filter((l) => /disk is full/.test(String(l)));
    await vi.waitFor(() => expect(full()).toHaveLength(1), { timeout: 60_000 });
    await sleep(1000);
    expect(w.runs.isActive(id)).toBe(true);
    expect(full()).toHaveLength(1);
    w.db.pragma("max_page_count = 1000000");
    const done = await w.settle(id);
    expect(done.state).toBe("review");
    expect(w.log(id)).toContain("part 39 ");
    w.close();
  });
});

describe("one background failure", () => {
  it("a look at the pull requests without git is tried again at the next look", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const w = world();
    const first = await w.run(w.task("One").id, 'put("nav.txt", "one");');
    const second = w.task("Two").id;
    w.answers.push({ pass: true });
    w.seat('if (!fs.existsSync("nav.txt")) { put("two.txt", "2"); console.log(JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "Done.\\n\\n## Waiting on files\\n- nav.txt: add a link", num_turns: 1 })); process.exit(0); }');
    w.starter.start(second);
    expect(await w.settle(second)).toMatchObject({ state: "todo", dependsOn: [first.id], queued: false });
    w.db.prepare("UPDATE tasks SET state = 'done' WHERE id = ?").run(first.id);
    const { PATH } = process.env;
    process.env.PATH = "/nowhere";
    try {
      await expect(w.checks.tick()).resolves.toBe(0);
    } finally {
      process.env.PATH = PATH;
    }
    await w.checks.tick();
    expect(w.get(second).queued).toBe(true);
    w.close();
  });

  it("a timed look that fails is said, and the next one runs", async () => {
    const said = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const w = world();
    const checks = new CheckLoop(w.db, w.bus, w.runs, { dataDir: w.dataDir, gh: null, pollMs: 10 });
    const broken = vi.spyOn(w.db, "prepare").mockImplementation(() => {
      throw new Error("not now");
    });
    checks.watch();
    // An error nobody catches fails the whole test run.
    await vi.waitFor(() => expect(said.mock.calls.length).toBeGreaterThan(1), { timeout: 60_000 });
    broken.mockRestore();
    checks.shutdown();
    expect(said.mock.calls[0]).toEqual(["Couldn't look at the pull requests:", "not now"]);
    w.close();
  });

  it("a listener that fails stops neither the others nor the work", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const bus = new EventBus();
    const heard: string[] = [];
    bus.subscribe(() => {
      throw new Error("broken");
    });
    bus.subscribe((e) => heard.push(e.type));
    expect(() => bus.publish({ type: "usage" })).not.toThrow();
    expect(heard).toEqual(["usage"]);
  });

  it("an error nobody caught is said in one line, and ends only a start that didn't work", () => {
    const proc = new EventEmitter();
    const said: string[] = [];
    const exit = vi.fn();
    let up = false;
    catchStrayErrors(() => up, exit, proc, (l) => said.push(l));
    const full = Object.assign(new Error("database or disk is full"), { code: "SQLITE_FULL" });
    proc.emit("uncaughtException", full);
    expect(said).toEqual(["The disk is full, so Roundtable can't save anything. Free some space. Then start Roundtable again."]);
    expect(exit).toHaveBeenCalledTimes(1);
    up = true;
    proc.emit("unhandledRejection", new Error("Git isn't installed"));
    expect(said.at(-1)).toMatch(/^Something went wrong in the background\. Roundtable goes on\. Details: Error: Git isn't installed/);
    expect(exit).toHaveBeenCalledTimes(1);
  });
});
