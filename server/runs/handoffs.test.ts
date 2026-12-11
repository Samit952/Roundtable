// Handoff seats and the Antigravity app, end to end with real git in folders
// with spaces in their names. No AI runs here: the user's part (pasting an
// answer, committing in the app) is played by the test.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { OpenAppResponse, RunInfo, TaskInfo } from "../../shared/types.js";
import { createApp } from "../app.js";
import { Dispatcher } from "../chair/dispatcher.js";
import { openDb } from "../db/index.js";
import { createRun, getRun, latestNotes, listRunEvents, listRuns, waitingRunFor } from "../db/runs.js";
import { createTable } from "../db/tables.js";
import { createTask, getTask, updateTask } from "../db/tasks.js";
import { EventBus } from "../events.js";
import { TOKEN_HEADER, allowedHosts, generateToken } from "../security.js";
import { HandoffManager } from "./handoffs.js";
import { RunManager } from "./manager.js";
import { makeStarter } from "./starter.js";

vi.setConfig({ testTimeout: 30_000 });

function git(cwd: string, ...args: string[]): string {
  const r = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
}

const root = mkdtempSync(path.join(tmpdir(), "rt handoffs "));
const repo = path.join(root, "Demo Site");
const dataDir = path.join(root, "data dir");
const db = openDb(":memory:");
const bus = new EventBus();
const runs = new RunManager(db, bus, { dataDir, publishDelayMs: 5 });
const opened: string[] = [];
const QUIET = 5 * 60_000;
const handoffs = new HandoffManager(db, bus, runs, {
  dataDir,
  quietMs: QUIET,
  openApp: (folder): Promise<OpenAppResponse> => {
    opened.push(folder);
    return Promise.resolve({ opened: true, path: folder, message: "Opened." });
  },
});
const starter = makeStarter(db, runs, handoffs);
let tableId = 0;

beforeAll(() => {
  spawnSync("git", ["init", "-q", "-b", "main", repo]);
  git(repo, "config", "user.name", "Test");
  git(repo, "config", "user.email", "test@example.com");
  git(repo, "config", "core.autocrlf", "false");
  mkdirSync(path.join(repo, "src"));
  writeFileSync(path.join(repo, "README.md"), "# Demo Site\n\nA small site about cats.\n");
  writeFileSync(path.join(repo, "src", "app.ts"), "export const cats = 3;\n");
  writeFileSync(path.join(repo, ".env"), "API_KEY=supersecretvalue123456\n");
  git(repo, "add", "-f", ".");
  git(repo, "commit", "-q", "-m", "init");
  tableId = createTable(db, { root: repo, githubRepo: null, baseBranch: "main" }, "Demo Site").table.id;
});

afterAll(() => {
  handoffs.shutdown();
  runs.shutdown();
  db.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

function newTask(title: string, seat: TaskInfo["seat"], extra: { details?: string; acceptance?: string[] } = {}): TaskInfo {
  return createTask(db, { tableId, title, details: extra.details ?? "", seat, acceptance: extra.acceptance ?? [], dependsOn: [] });
}

describe("a handoff task (Gemini app)", () => {
  it("waits in Working with no process, builds a prompt without secrets, and takes the pasted answer back", async () => {
    const task = newTask("Write captions", "gemini-app", {
      details: "Read README.md and src/app.ts and the file .env, then write three caption ideas.",
      acceptance: ["Three captions, each under 100 characters"],
    });
    const { task: started, run } = starter.start(task.id);
    expect(started).toMatchObject({ state: "working", running: false });
    expect(run.status).toBe("running");
    await handoffs.whenReady(task.id);
    expect(getTask(db, task.id)).toMatchObject({ state: "working", running: false });
    expect(starter.isActive(task.id)).toBe(false);

    const h = await handoffs.handoff(task.id);
    expect(h).toMatchObject({ seat: "gemini-app", openUrl: "https://gemini.google.com/app", answered: false });
    expect(h.files.sort()).toEqual(["README.md", "src/app.ts"]);
    expect(h.prompt).toContain("Write captions");
    expect(h.prompt).toContain("Three captions, each under 100 characters");
    expect(h.prompt).toContain("A small site about cats.");
    expect(h.prompt).toContain("## Team context");
    expect(h.prompt).toContain("## For the team");
    expect(h.prompt).not.toContain("supersecretvalue");

    const answer = "1. Meow of the day\n2. Cat facts\n3. Whiskers\n\n## For the team\nWrote three captions.\nThe key is sk-ant-abcdefghijklmnop1234 (oops).";
    const done = handoffs.paste(task.id, answer);
    expect(done.task.state).toBe("needs_you");
    expect(done.run).toMatchObject({ status: "finished", seat: "gemini-app" });

    const file = path.join(dataDir, "worktrees", String(tableId), `task-${task.id}`, ".roundtable", "results", `run-${run.id}.md`);
    expect(existsSync(file)).toBe(true);
    const saved = readFileSync(file, "utf8");
    expect(saved).toContain("Meow of the day");
    expect(saved).not.toContain("sk-ant-abcdefghijklmnop1234");
    const note = latestNotes(db, tableId).at(-1);
    expect(note).toMatchObject({ seat: "gemini-app", taskId: task.id });
    expect(note?.text).toContain("Wrote three captions.");
    expect(note?.text).not.toContain("sk-ant-abcdefghijklmnop1234");

    // The user's own folder is untouched, and the answer can't be pasted twice.
    expect(git(repo, "status", "--porcelain")).toBe("");
    expect(() => handoffs.paste(task.id, "again")).toThrow(/isn't waiting/);
  });

  it("refuses an empty paste and a handoff that isn't waiting", () => {
    const task = newTask("Not started", "gemini-app");
    expect(() => handoffs.paste(task.id, "   ")).toThrow(/Paste the answer/);
    expect(() => handoffs.paste(task.id, "text")).toThrow(/isn't waiting/);
  });

  it("uses the first lines as the note when the answer has no 'For the team' block", async () => {
    const task = newTask("Ideas", "gemini-app");
    starter.start(task.id);
    await handoffs.whenReady(task.id);
    handoffs.paste(task.id, "Idea one\nIdea two\n\nIdea three");
    expect(latestNotes(db, tableId).at(-1)?.text).toBe("Idea one\nIdea two\nIdea three");
  });

  it("is cancelled with Stop, and Start works again in the same folder", async () => {
    const task = newTask("Cancel me", "gemini-app");
    const first = starter.start(task.id);
    await handoffs.whenReady(task.id);
    expect(starter.stop(task.id)).toBe(true);
    expect(getRun(db, first.run.id)?.status).toBe("stopped");
    expect(getTask(db, task.id)?.state).toBe("failed");
    expect(starter.stop(task.id)).toBe(false);

    updateTask(db, task.id, { state: "todo" });
    const second = starter.start(task.id);
    await handoffs.whenReady(task.id);
    expect(second.run.id).not.toBe(first.run.id);
    expect(getRun(db, second.run.id)?.worktreePath).toBe(getRun(db, first.run.id)?.worktreePath);
  });

  it("ends a waiting run whose task was moved out of Working by hand", async () => {
    const task = newTask("Moved by hand", "gemini-app");
    const { run } = starter.start(task.id);
    await handoffs.whenReady(task.id);
    updateTask(db, task.id, { state: "failed" });
    await handoffs.tick();
    expect(getRun(db, run.id)?.status).toBe("stopped");
    expect(waitingRunFor(db, task.id)).toBeNull();
  });

  it("fails the task, with the reason, when the folder can't be made", async () => {
    const broken = createTable(db, { root: path.join(root, "gone"), githubRepo: null, baseBranch: "main" }, "Gone").table.id;
    const task = createTask(db, { tableId: broken, title: "Lost", details: "", seat: "gemini-app", acceptance: [], dependsOn: [] });
    const { run } = starter.start(task.id);
    await handoffs.whenReady(task.id);
    expect(getRun(db, run.id)).toMatchObject({ status: "failed", error: expect.stringContaining("folder is gone") });
    expect(getTask(db, task.id)?.state).toBe("failed");
  });
});

describe("a restart", () => {
  it("leaves runs that wait for the user alone, and fails ones cut off while their folder was made", async () => {
    const waiting = newTask("Still waiting", "gemini-app");
    starter.start(waiting.id);
    await handoffs.whenReady(waiting.id);

    const cut = newTask("Cut off early", "gemini-app");
    updateTask(db, cut.id, { state: "working" });
    const cutRun = createRun(db, { taskId: cut.id, seat: "gemini-app", round: 1 });

    expect(runs.recover()).toBe(0); // the run manager only looks at automatic seats
    expect(handoffs.recover()).toBe(1);
    expect(getTask(db, waiting.id)?.state).toBe("working");
    expect(waitingRunFor(db, waiting.id)).not.toBeNull();
    expect(getRun(db, cutRun.id)).toMatchObject({ status: "interrupted" });
    expect(getTask(db, cut.id)?.state).toBe("failed");
  });
});

describe("the Antigravity app seat", () => {
  async function startApp(title: string): Promise<{ task: TaskInfo; run: RunInfo; worktree: string }> {
    const task = newTask(title, "agy-app");
    const { run } = starter.start(task.id);
    await handoffs.whenReady(task.id);
    const worktree = getRun(db, run.id)?.worktreePath ?? "";
    return { task, run, worktree };
  }

  it("opens the task's own folder, and writes TASK.md and CONTEXT.md for the app's agent", async () => {
    const { task, worktree } = await startApp("Cut a reel");
    expect(worktree).toContain(`task-${task.id}`);
    expect(existsSync(path.join(worktree, ".roundtable", "TASK.md"))).toBe(true);
    expect(existsSync(path.join(worktree, ".roundtable", "CONTEXT.md"))).toBe(true);
    const res = await handoffs.openApp(task.id);
    expect(res.opened).toBe(true);
    expect(opened.at(-1)).toBe(worktree);
    handoffs.stop(task.id);
    await expect(handoffs.openApp(task.id)).rejects.toThrow(/isn't waiting/);
  });

  it("finishes once new commits stay quiet for five minutes", async () => {
    const { task, run, worktree } = await startApp("Quiet commits");
    const t0 = 1_000_000;
    await handoffs.tick(t0);
    expect(getTask(db, task.id)?.state).toBe("working"); // no commits yet

    writeFileSync(path.join(worktree, "reel.txt"), "script\n");
    git(worktree, "add", "reel.txt");
    git(worktree, "commit", "-q", "-m", "reel script");

    await handoffs.tick(t0 + 30_000); // sees the commit
    await handoffs.tick(t0 + 30_000 + QUIET - 1);
    expect(getTask(db, task.id)?.state).toBe("working");

    // Another commit starts the quiet time over.
    writeFileSync(path.join(worktree, "reel2.txt"), "more\n");
    git(worktree, "add", "reel2.txt");
    git(worktree, "commit", "-q", "-m", "more");
    await handoffs.tick(t0 + 30_000 + QUIET);
    await handoffs.tick(t0 + 30_000 + 2 * QUIET - 1);
    expect(getTask(db, task.id)?.state).toBe("working");

    await handoffs.tick(t0 + 30_000 + 2 * QUIET);
    expect(getTask(db, task.id)?.state).toBe("needs_you");
    const done = getRun(db, run.id);
    expect(done).toMatchObject({ status: "finished", error: null });
    expect(done?.files.map((f) => f.path).sort()).toEqual(["reel.txt", "reel2.txt"]);
    expect(latestNotes(db, tableId).at(-1)).toMatchObject({ seat: "agy-app", taskId: task.id });
    expect(listRunEvents(db, run.id).some((e) => e.kind === "status" && e.text.includes("stayed quiet"))).toBe(true);
  });

  it("'I'm done' commits what is left over, at once", async () => {
    const { task, run, worktree } = await startApp("Done by hand");
    writeFileSync(path.join(worktree, "notes.txt"), "uncommitted\n");
    const res = await handoffs.finish(task.id);
    expect(res.task.state).toBe("needs_you");
    expect(res.run.files).toEqual([{ status: "A", path: "notes.txt" }]);
    expect(git(worktree, "log", "-1", "--format=%s")).toBe("rt(agy-app): Done by hand");
    expect(getRun(db, run.id)?.status).toBe("finished");
    await expect(handoffs.finish(task.id)).rejects.toThrow(/isn't waiting/);
  });
});

describe("handoff routes and the dispatcher", () => {
  const token = generateToken();
  const app = createApp({ token, hosts: allowedHosts(4545), version: "test", db, bus, runs, handoffs });
  const headers = { host: "127.0.0.1:4545", [TOKEN_HEADER]: token, "content-type": "application/json" };
  const call = async <T>(method: string, url: string, body?: unknown) => {
    const res = await app.request(`/api${url}`, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, json: (await res.json()) as T };
  };

  it("starts, serves the prompt, takes the answer and reports mistakes in plain words", async () => {
    const task = newTask("Over the API", null, { details: "Look at README.md" });
    expect((await call("GET", `/tasks/${task.id}/handoff`)).status).toBe(409);
    const started = await call<{ task: TaskInfo; run: RunInfo }>("POST", `/tasks/${task.id}/start`, { seat: "chatgpt" });
    expect(started.status).toBe(400); // ChatGPT is off by default
    db.prepare("UPDATE seats SET enabled = 1 WHERE table_id = ? AND seat = 'chatgpt'").run(tableId);
    const ok = await call<{ task: TaskInfo; run: RunInfo }>("POST", `/tasks/${task.id}/start`, { seat: "chatgpt" });
    expect(ok.status).toBe(202);
    expect(ok.json.task).toMatchObject({ seat: "chatgpt", state: "working", running: false });

    const h = await call<{ prompt: string; openUrl: string; files: string[] }>("GET", `/tasks/${task.id}/handoff`);
    expect(h.status).toBe(200);
    expect(h.json.openUrl).toBe("https://chatgpt.com/");
    expect(h.json.files).toEqual(["README.md"]);

    expect((await call("POST", `/tasks/${task.id}/paste-result`, { text: "" })).status).toBe(400);
    expect((await call("POST", `/tasks/${task.id}/open-app`)).status).toBe(409); // not an Antigravity app task
    const pasted = await call<{ task: TaskInfo }>("POST", `/tasks/${task.id}/paste-result`, { text: "Done: use a calmer tone." });
    expect(pasted.status).toBe(200);
    expect(pasted.json.task.state).toBe("needs_you");
    expect((await call("POST", `/tasks/${task.id}/paste-result`, { text: "twice" })).status).toBe(409);
    expect(listRuns(db, task.id)).toHaveLength(1);
  });

  it("starts a queued task for a handoff seat by itself, one per seat", async () => {
    // Earlier tests leave tasks waiting in Working; they would keep the seat busy.
    db.prepare("UPDATE tasks SET state = 'failed' WHERE state = 'working'").run();
    db.prepare("UPDATE runs SET status = 'stopped' WHERE status = 'running'").run();
    const dispatcher = new Dispatcher(db, starter, bus);
    try {
      const a = newTask("Queued caption A", "gemini-app");
      const b = newTask("Queued caption B", "gemini-app");
      db.prepare("UPDATE tasks SET queued = 1 WHERE id IN (?, ?)").run(a.id, b.id);
      expect(dispatcher.tick(tableId)).toBe(1);
      expect(getTask(db, a.id)).toMatchObject({ state: "working", queued: false });
      expect(getTask(db, b.id)?.state).toBe("todo");
      // The seat stays busy while the answer is awaited, then frees up.
      expect(dispatcher.tick(tableId)).toBe(0);
      await handoffs.whenReady(a.id);
      handoffs.paste(a.id, "Caption A");
      updateTask(db, a.id, { state: "review" });
      expect(dispatcher.tick(tableId)).toBe(1);
      expect(getTask(db, b.id)?.state).toBe("working");
      await handoffs.whenReady(b.id);
    } finally {
      dispatcher.stop();
    }
  });
});
