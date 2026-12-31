// What Roundtable does with a task's pull request once it is open: the final
// recheck before an auto-merge, bringing a moved base branch in, and pull requests
// that were merged or closed on GitHub. Real git with a local bare repo as origin,
// a small stand-in for GitHub that works on that repo, scripted seats and a
// scripted Chair. Nothing leaves the temp folder.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SeatId, TaskInfo, UpdateTableRequest } from "../../shared/types.js";
import { createApp } from "../app.js";
import { listChecks } from "../db/checks.js";
import { openDb } from "../db/index.js";
import { addNote, taskWorktree } from "../db/runs.js";
import { createTable, updateTable } from "../db/tables.js";
import { createTask, getTask } from "../db/tasks.js";
import { EventBus } from "../events.js";
import { RunManager } from "../runs/manager.js";
import { makeStarter } from "../runs/starter.js";
import { TOKEN_HEADER, allowedHosts, generateToken } from "../security.js";
import type { RunResult } from "../system/which.js";
import { CheckLoop } from "./check.js";

// Real git, many times over, which is slow on Windows.
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function sh(cwd: string, ...args: string[]): { code: number | null; out: string; err: string } {
  const r = spawnSync("git", args, { cwd, encoding: "utf8" });
  return { code: r.status, out: (r.stdout ?? "").trim(), err: (r.stderr ?? "").trim() };
}
function git(cwd: string, ...args: string[]): string {
  const r = sh(cwd, ...args);
  if (r.code !== 0) throw new Error(`git ${args.join(" ")}: ${r.err}`);
  return r.out;
}

type Pr = { number: number; state: "open" | "closed"; merged: boolean; mergedAt: string | null; head: string; base: string; sha: string | null; title: string; body: string; state2?: string; mergeSha?: string };
const ok = (v: unknown): RunResult => ({ code: 0, stdout: typeof v === "string" ? v : JSON.stringify(v), stderr: "", timedOut: false });
const bad = (stderr: string): RunResult => ({ code: 1, stdout: "", stderr, timedOut: false });

/** GitHub, as far as `gh api` sees it, over a bare repo. A merge is a squash made in a scratch clone. */
class GitHub {
  prs: Pr[] = [];
  calls: string[] = [];
  /** Commits that were merged, in order. */
  mergedShas: string[] = [];
  /** GitHub's own checks on a commit. */
  ci: (sha: string) => { name: string; status: string; conclusion: string | null }[] = () => [];
  /** Runs before each answer: a slow line, or something that happens meanwhile. */
  before: (call: string) => unknown = () => undefined;
  private next = 5;
  private clones = 0;
  constructor(
    private readonly origin: string,
    private readonly root: string,
  ) {}

  head(branch: string): string | null {
    const r = sh(this.origin, "rev-parse", "--verify", "-q", `refs/heads/${branch}`);
    return r.code === 0 ? r.out : null;
  }

  clone(): string {
    const dir = path.join(this.root, `clone ${this.clones++}`);
    // In the clone itself, not after it: Git for Windows changes the line ends of the files as it makes them.
    git(this.root, "clone", "-q", "-c", "core.autocrlf=false", this.origin, dir);
    git(dir, "config", "user.name", "Someone");
    git(dir, "config", "user.email", "someone@example.com");
    return dir;
  }

  /** Commits files to a branch from another computer. */
  push(branch: string, files: Record<string, string>, message = "from elsewhere"): string {
    const dir = this.clone();
    git(dir, "checkout", "-q", branch);
    for (const [f, text] of Object.entries(files)) writeFileSync(path.join(dir, f), text);
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", message);
    git(dir, "push", "-q", "origin", `HEAD:refs/heads/${branch}`);
    return git(dir, "rev-parse", "HEAD");
  }

  /** Squash-merges a pull request, like the button on GitHub. False when it conflicts. */
  merge(n: number): boolean {
    const pr = this.prs.find((p) => p.number === n);
    const sha = pr && this.head(pr.head);
    if (!pr || !sha) return false;
    const dir = this.clone();
    git(dir, "checkout", "-q", pr.base);
    if (sh(dir, "merge", "--squash", sha).code !== 0) return false;
    git(dir, "commit", "-q", "--allow-empty", "-m", `${pr.title} (#${n})`);
    git(dir, "push", "-q", "origin", `HEAD:refs/heads/${pr.base}`);
    Object.assign(pr, { state: "closed", merged: true, mergedAt: new Date().toISOString(), sha, mergeSha: git(dir, "rev-parse", "HEAD") });
    this.mergedShas.push(sha);
    return true;
  }

  private mergeable(pr: Pr): string {
    if (pr.state2) return pr.state2;
    const dir = this.clone();
    git(dir, "checkout", "-q", pr.base);
    return sh(dir, "merge", "--no-commit", "--no-ff", `origin/${pr.head}`).code === 0 ? "clean" : "dirty";
  }

  private view(pr: Pr): unknown {
    return {
      number: pr.number,
      html_url: `https://github.com/me/demo/pull/${pr.number}`,
      state: pr.state,
      merged: pr.merged,
      merged_at: pr.mergedAt,
      merge_commit_sha: pr.mergeSha ?? null,
      head: { ref: pr.head, sha: pr.state === "open" ? this.head(pr.head) : pr.sha },
      base: { ref: pr.base },
      mergeable_state: pr.state === "open" ? this.mergeable(pr) : "unknown",
    };
  }

  run = async (args: string[]): Promise<RunResult> => {
    const ep = args.find((a) => a.startsWith("repos/") || a === "user") ?? "";
    const method = args.includes("-X") ? (args[args.indexOf("-X") + 1] ?? "GET") : "GET";
    const body = args.includes("--input") ? (JSON.parse(readFileSync(args[args.indexOf("--input") + 1] ?? "", "utf8")) as Record<string, string>) : {};
    const call = `${method} ${ep}`;
    this.calls.push(call);
    // GitHub answers with what is true when asked; the answer can take a while to arrive.
    const answer = this.answer(ep, method, body, args);
    await this.before(call);
    return answer();
  };

  private answer(ep: string, method: string, body: Record<string, string>, args: string[]): () => RunResult {
    const now = (r: RunResult) => () => r;
    if (ep === "user") return now(ok("me\n"));
    if (ep.startsWith("repos/me/demo/pulls?")) {
      const branch = /head=[^:]+:([^&]+)/.exec(ep)?.[1];
      return now(ok(this.prs.filter((p) => p.state === "open" && p.head === branch).map((p) => this.view(p))));
    }
    if (ep === "repos/me/demo/pulls" && method === "POST") {
      const pr: Pr = { number: this.next++, state: "open", merged: false, mergedAt: null, head: body.head ?? "", base: body.base ?? "", sha: null, title: body.title ?? "", body: body.body ?? "" };
      this.prs.push(pr);
      return now(ok(this.view(pr)));
    }
    const one = /^repos\/me\/demo\/pulls\/(\d+)$/.exec(ep);
    if (one) {
      const pr = this.prs.find((p) => p.number === Number(one[1]));
      return now(pr ? ok(this.view(pr)) : bad("Not Found"));
    }
    const merge = /^repos\/me\/demo\/pulls\/(\d+)\/merge$/.exec(ep);
    if (merge) {
      return () => {
        const pr = this.prs.find((p) => p.number === Number(merge[1]));
        if (!pr) return bad("Not Found");
        if (args.find((a) => a.startsWith("sha="))?.slice(4) !== this.head(pr.head)) return bad("Head branch was modified. Review and try the merge again.");
        return this.merge(pr.number) ? ok({ merged: true }) : bad("Pull Request is not mergeable");
      };
    }
    if (/\/reviews\?/.test(ep)) return now(ok([]));
    const runs = /^repos\/me\/demo\/commits\/([0-9a-f]+)\/check-runs/.exec(ep);
    if (runs) return now(ok({ check_runs: this.ci(runs[1] ?? "") }));
    if (/\/status\b/.test(ep)) return now(ok({ statuses: [] }));
    return now(bad("Review cannot be requested from pull request author."));
  }
}

/** The start of a scripted seat: Claude Code's output format, and the task's number and text. */
const SEAT_HEAD = `import fs from "node:fs"; import path from "node:path"; import { execFileSync } from "node:child_process";
const line = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
const id = Number(/task-(\\d+)/.exec(process.cwd())?.[1]);
const task = fs.readFileSync(".roundtable/TASK.md", "utf8"), context = fs.readFileSync(".roundtable/CONTEXT.md", "utf8");
const round = Number(/^Round (\\d+)/im.exec(task)?.[1] ?? 1);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
line({ type: "system", subtype: "init", session_id: "s-" + id });
const say = (text) => line({ type: "result", subtype: "success", is_error: false, result: text, num_turns: 1, duration_ms: 5 });
const crash = () => { line({ type: "result", subtype: "error_during_execution", is_error: true, result: "It broke.", num_turns: 1 }); process.exitCode = 1; };
const end = "Done.\\n\\n## For the team\\nDone.";
`;

const open: { close: () => void }[] = [];
afterEach(() => {
  for (const w of open.splice(0)) w.close();
});

async function world(o: { files?: Record<string, string>; seat: string; table?: UpdateTableRequest; verdict?: (input: string, n: number) => unknown; remote?: boolean; gh?: boolean; ciWaitMs?: number }) {
  const root = mkdtempSync(path.join(tmpdir(), "rt pr "));
  const origin = path.join(root, "origin.git");
  const repo = path.join(root, "Demo Site");
  const dataDir = path.join(root, "data dir");
  mkdirSync(repo);
  git(root, "init", "-q", "--bare", "-b", "main", origin);
  git(repo, "init", "-q", "-b", "main");
  git(repo, "config", "user.name", "Test");
  git(repo, "config", "user.email", "test@example.com");
  git(repo, "config", "core.autocrlf", "false");
  for (const [f, text] of Object.entries(o.files ?? { "README.md": "# Demo\n" })) writeFileSync(path.join(repo, f), text);
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "init");
  if (o.remote !== false) {
    git(repo, "remote", "add", "origin", origin);
    git(repo, "push", "-q", "origin", "main");
  }
  const seatFile = path.join(root, "seat.mjs");
  writeFileSync(seatFile, `${SEAT_HEAD}\n${o.seat}\n`);
  const db = openDb(":memory:");
  const bus = new EventBus();
  const gh = new GitHub(origin, root);
  const runs = new RunManager(db, bus, { dataDir, findClaude: () => ({ file: process.execPath, prefixArgs: [seatFile] }), findAgy: () => null, findCodex: () => null, publishDelayMs: 5 });
  const chair: string[] = [];
  const checks = new CheckLoop(db, bus, runs, {
    dataDir,
    call: ({ input }) => {
      chair.push(input);
      return Promise.resolve({ ok: true, text: JSON.stringify(o.verdict?.(input, chair.length) ?? { pass: true, problems: [], feedback_for_seat: "" }) });
    },
    gh: o.gh === false ? null : gh.run,
    ciWaitMs: o.ciWaitMs ?? 0,
  });
  const starter = makeStarter(runs, checks);
  checks.attach(starter);
  const tableId = createTable(db, { root: repo, githubRepo: o.remote === false ? null : "me/demo", baseBranch: "main" }, "Demo Site").table.id;
  updateTable(db, tableId, { installFirst: false, checkCommand: null, checker: "chair", ...o.table });
  const token = generateToken();
  const app = createApp({ token, hosts: allowedHosts(4545), version: "test", db, bus, runs, checks });
  const get = (id: number): TaskInfo => {
    const t = getTask(db, id);
    if (!t) throw new Error(`no task ${id}`);
    return t;
  };
  const w = {
    root, repo, origin, db, bus, gh, runs, checks, starter, tableId, chair, get,
    add: (title: string, extra: Partial<{ seat: SeatId; dependsOn: number[] }> = {}) => createTask(db, { tableId, title, details: "", seat: "claude", acceptance: ["It works"], dependsOn: [], ...extra }).id,
    async api(method: string, url: string, body?: unknown): Promise<{ status: number; json: { error?: string } & Partial<TaskInfo> }> {
      const res = await app.request(`/api${url}`, { method, headers: { host: "127.0.0.1:4545", [TOKEN_HEADER]: token, "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
      return { status: res.status, json: (await res.json()) as { error?: string } & Partial<TaskInfo> };
    },
    /** Waits until nothing goes on for the task. */
    async settle(id: number): Promise<TaskInfo> {
      const until = Date.now() + 60_000;
      while (Date.now() < until) {
        await runs.whenDone(id);
        await checks.whenDone(id);
        if (!runs.isActive(id) && !checks.isChecking(id) && !["working", "checking"].includes(get(id).state)) return get(id);
        await sleep(10);
      }
      throw new Error(`task ${id} is still ${get(id).state}`);
    },
    /** One round with the seat and its check. */
    async work(id: number): Promise<TaskInfo> {
      starter.start(id);
      return w.settle(id);
    },
    /** A look at the pull requests, and everything it set going. */
    async look(ids: number[]): Promise<void> {
      await checks.tick();
      for (const id of ids) await w.settle(id);
    },
    log: (id: number) =>
      (db.prepare("SELECT e.data FROM run_events e JOIN runs r ON r.id = e.run_id WHERE r.task_id = ? ORDER BY e.id").all(id) as { data: string }[]).map((e) => (JSON.parse(e.data) as { text?: string }).text ?? "").join("\n"),
    folder: (id: number) => taskWorktree(db, id).path ?? "",
    /** Does the check command pass on what is on main now? */
    mainPasses(command: string): boolean {
      return spawnSync(command, { cwd: gh.clone(), shell: true }).status === 0;
    },
    mainFiles: () => git(origin, "ls-tree", "--name-only", "main").split("\n"),
    close() {
      checks.shutdown();
      runs.shutdown();
      db.close();
      rmSync(root, { recursive: true, force: true });
    },
  };
  open.push(w);
  return w;
}

/** Each task adds its own file. */
const OWN_FILE = 'fs.writeFileSync(`file-${id}.txt`, `round ${round}\\n`); say(end);';

/** Every name in use*.txt must be in lib.txt. Task 1 renames greet to hello, task 2 adds a file that still uses greet. */
const NAMES_CHECK = "node check.mjs";
const NAMES_FILES = {
  "lib.txt": "greet\n",
  "use1.txt": "greet\n",
  "check.mjs": 'import fs from "node:fs";\nconst lib = fs.readFileSync("lib.txt", "utf8");\nfs.appendFileSync("../checked.log", process.cwd() + "\\n");\nfor (const f of fs.readdirSync(".")) if (f.startsWith("use") && !lib.includes(fs.readFileSync(f, "utf8").trim())) { console.log(`${f} uses a name that is gone`); process.exit(1); }\n',
};
const NAMES_SEAT = 'if (id === 1) { fs.writeFileSync("lib.txt", "hello\\n"); fs.writeFileSync("use1.txt", "hello\\n"); } else if (round === 1) fs.writeFileSync(`use${id}.txt`, "greet\\n"); else fs.writeFileSync(`use${id}.txt`, "hello\\n"); say(end);';

describe("auto-merge decides on what is true right before the merge", () => {
  it("doesn't merge once you turned it off, asked for changes, or deleted the task while GitHub was answering", async () => {
    const w = await world({ seat: OWN_FILE, table: { autoMerge: true } });
    const off = w.add("Turned off");
    await w.work(off);
    w.gh.before = (call) => {
      if (/commits\/.*\/status/.test(call)) updateTable(w.db, w.tableId, { autoMerge: false });
    };
    await w.look([off]);
    expect(w.get(off).state).toBe("review");
    expect(w.gh.mergedShas).toEqual([]);

    updateTable(w.db, w.tableId, { autoMerge: true });
    let sent: Promise<unknown> | null = null;
    w.gh.before = (call) => {
      if (/commits\/.*\/status/.test(call)) sent ??= w.checks.feedback(off, "Please use blue.");
      return sleep(150);
    };
    await w.checks.tick();
    await sent;
    expect(w.gh.mergedShas).toEqual([]);
    w.gh.before = () => undefined;
    await w.settle(off);

    const gone = w.add("Deleted");
    updateTable(w.db, w.tableId, { autoMerge: false });
    await w.work(gone);
    updateTable(w.db, w.tableId, { autoMerge: true });
    w.db.prepare("UPDATE tasks SET state = 'done' WHERE id = ?").run(off);
    let status = 0;
    w.gh.before = async (call) => {
      if (/commits\/.*\/status/.test(call)) status = (await w.api("DELETE", `/tasks/${gone}`)).status;
    };
    await w.checks.tick();
    expect(status).toBe(200);
    expect(w.gh.mergedShas).toEqual([]);
  });

  it("an older answer from GitHub never replaces feedback you sent meanwhile, or touches files under a working seat", async () => {
    const w = await world({ files: { "a.txt": "one\n" }, seat: 'fs.writeFileSync("a.txt", `mine ${round}\\n`); fs.writeFileSync("seen.txt", task); say(end);' });
    const id = w.add("Change a");
    await w.work(id);
    w.gh.push("main", { "a.txt": "theirs\n" });
    let sent: Promise<unknown> | null = null;
    w.gh.before = async (call) => {
      if (!/pulls\/\d+$/.test(call) || sent) return;
      sent = w.checks.feedback(id, "PLEASE USE BLUE");
      await sent;
    };
    // The seat's folder takes a moment to get ready, so the answer lands before its instructions are written.
    const lock = w.runs.withTableLock.bind(w.runs);
    w.runs.withTableLock = async (tableId, fn) => {
      if (w.runs.isActive(id)) await sleep(400);
      return lock(tableId, fn);
    };
    await w.checks.tick();
    await sent;
    await w.settle(id);
    const rows = listChecks(w.db, id).filter((c) => c.pass === false);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ source: "user" });
    expect(readFileSync(path.join(w.folder(id), "seen.txt"), "utf8")).toContain("PLEASE USE BLUE");
  });

  it("a task is busy while Roundtable merges the base into its folder, so it can't start in the middle", async () => {
    const w = await world({
      files: { "a.txt": "a\n", "b.txt": "b\n" },
      seat: 'if (id === 1) fs.writeFileSync("a.txt", "one\\n"); else fs.writeFileSync("b.txt", `two ${round}\\n`); say(id === 2 && round === 1 ? "Part.\\n\\n## Waiting on files\\n- a.txt: add my line\\n\\n## For the team\\nok" : end);',
    });
    const [a, b] = [w.add("A"), w.add("B")];
    await w.work(a);
    expect((await w.work(b)).state).toBe("todo");
    w.gh.merge(5);
    const lock = w.runs.withTableLock.bind(w.runs);
    let status = 0;
    w.runs.withTableLock = (tableId, fn) =>
      lock(tableId, async () => {
        status ||= (await w.api("POST", `/tasks/${b}/start`)).status;
        return fn();
      });
    await w.checks.tick();
    expect(status).toBe(409);
    expect(w.get(b)).toMatchObject({ state: "todo", queued: true });
    expect(readFileSync(path.join(w.folder(b), "a.txt"), "utf8")).toBe("one\n");
  });
});

describe("auto-merge and GitHub's checks", () => {
  it("gives them time to start on every new commit, and merges a project that has none after that", async () => {
    const w = await world({ seat: OWN_FILE, table: { autoMerge: true }, ciWaitMs: 1500 });
    const id = w.add("Fresh");
    await w.work(id);
    await w.look([id]);
    expect(w.gh.mergedShas).toEqual([]);
    expect(w.log(id)).toMatch(/shows no checks on this commit yet/);
    // They show up, and fail.
    w.gh.ci = () => [{ name: "test", status: "completed", conclusion: "failure" }];
    await sleep(1600);
    await w.look([id]);
    expect(w.log(id)).toMatch(/GitHub's checks failed \(test\)/);

    // A new round is a new commit: the wait starts again.
    w.gh.ci = () => [];
    await w.checks.feedback(id, "Again.");
    await w.settle(id);
    await w.look([id]);
    expect(w.gh.mergedShas).toEqual([]);
    await sleep(1600);
    await w.look([id]);
    expect(w.get(id).state).toBe("done");
    expect(w.log(id)).toMatch(/not set up \(none to wait for\)/);
  });
});

describe("a change that is too long for the Chair's check", () => {
  const long = (file: string) => `fs.mkdirSync("src", { recursive: true }); fs.writeFileSync("${file}", "const a = 1;\\n".repeat(6000)); fs.writeFileSync("src/z.js", "z\\n"); say(end);`;

  it("is named in the log and the pull request, and isn't merged by itself", async () => {
    const w = await world({ seat: long("src/a.js"), table: { autoMerge: true } });
    const id = w.add("Long one");
    expect((await w.work(id)).state).toBe("review");
    expect(w.chair[0]).toMatch(/you don't see all of src\/a\.js\./);
    expect(w.log(id)).toMatch(/the Chair doesn't see all of src\/a\.js\. Look at those yourself before you merge/);
    expect(w.gh.prs[0]?.body).toMatch(/It didn't see all of: `src\/a\.js`/);
    expect(listChecks(w.db, id)[0]).toMatchObject({ pass: true, unseen: ["src/a.js"] });
    await w.look([id]);
    expect(w.gh.mergedShas).toEqual([]);
    expect(w.log(id)).toMatch(/Auto-merge is on, but the changes were too long to show the Chair all of src\/a\.js/);
  });

  it("is merged when only a lock file was too long", async () => {
    const w = await world({ seat: long("package-lock.json"), table: { autoMerge: true } });
    const id = w.add("Long lock file");
    await w.work(id);
    expect(w.gh.prs[0]?.body).toMatch(/It didn't see all of: `package-lock\.json`/);
    await w.look([id]);
    expect(w.get(id).state).toBe("done");
  });
});

describe("auto-merge merges only the commit that was checked", () => {
  it("leaves a commit that was pushed after the check to you, and says why", async () => {
    const w = await world({ seat: OWN_FILE, table: { autoMerge: true } });
    const id = w.add("Add a file");
    const t = await w.work(id);
    const checked = w.gh.head(t.branch ?? "");
    expect(listChecks(w.db, id)[0]?.commitSha).toBe(checked);
    const newer = w.gh.push(t.branch ?? "", { "later.txt": "nobody checked this\n" });
    await w.look([id]);
    await w.look([id]);
    expect(w.get(id).state).toBe("review");
    expect(w.mainFiles()).not.toContain("later.txt");
    const said = w.log(id).split("\n").filter((l) => l.includes(newer.slice(0, 7)));
    expect(said).toHaveLength(1);
    expect(said[0]).toMatch(/weren't checked here/);
  });

  it("leaves one that holds a secret to you, until it is out of the files", async () => {
    const w = await world({ seat: OWN_FILE, table: { autoMerge: true, checkCommand: "node -v" } });
    const id = w.add("One");
    await w.work(id);
    w.gh.push(w.get(id).branch ?? "", { ".env": "A=1\n" });
    git(w.folder(id), "pull", "-q", "origin", w.get(id).branch ?? "");
    // A pull request with such a file in it, and a check with no commit.
    w.db.prepare("UPDATE checks SET commit_sha = NULL").run();
    const held = async () => {
      for (let i = 0; i < 3; i++) await w.look([id]);
      expect(w.get(id).state).toBe("review");
      expect(w.mainFiles()).not.toContain(".env");
    };
    await held();
    expect(w.log(id)).toMatch(/Auto-merge is on, but this pull request holds what looks like a secret \(\.env: a file that usually holds secrets\)/);
    // Another round doesn't settle it as long as the file is there.
    await w.checks.feedback(id, "Something else.");
    await w.settle(id);
    await held();
    rmSync(path.join(w.folder(id), ".env"));
    await w.checks.feedback(id, "Take it out.");
    await w.settle(id);
    for (let i = 0; i < 3; i++) await w.look([id]);
    expect(w.get(id).state).toBe("done");
    expect(w.mainFiles()).not.toContain(".env");
  });

  it("a task that passed before commits were saved is rechecked, then merged", async () => {
    const w = await world({ files: NAMES_FILES, seat: NAMES_SEAT, table: { autoMerge: true, checkCommand: NAMES_CHECK } });
    const id = w.add("Rename greet to hello");
    await w.work(id);
    w.db.prepare("UPDATE checks SET commit_sha = NULL").run();
    await w.look([id]);
    await w.look([id]);
    expect(w.get(id).state).toBe("done");
    expect(readFileSync(path.join(path.dirname(w.folder(id) || path.join(w.root, "data dir", "worktrees", String(w.tableId), "x")), "checked.log"), "utf8").trim().split("\n")).toHaveLength(2);
  });
});

describe("auto-merge when the base branch moved since the check", () => {
  it("runs the check command on the two together and doesn't merge what breaks", async () => {
    const w = await world({ files: NAMES_FILES, seat: NAMES_SEAT, table: { autoMerge: true, checkCommand: NAMES_CHECK } });
    const [a, b] = [w.add("Rename greet to hello"), w.add("Add a page that greets")];
    await w.work(a);
    await w.work(b);
    for (let i = 0; i < 4; i++) await w.look([a, b]);
    expect(w.get(a).state).toBe("done");
    expect(w.mainPasses(NAMES_CHECK)).toBe(true);
    const t = w.get(b);
    expect(t.state).toBe("needs_you");
    expect(listChecks(w.db, b)[0]).toMatchObject({ pass: false, command: NAMES_CHECK, commandPassed: false, commandOutput: expect.stringContaining("use2.txt uses a name that is gone") });
    // No AI was asked, and nothing was pushed.
    expect(w.chair).toHaveLength(2);
    expect(w.gh.head(t.branch ?? "")).toBe(git(w.folder(b), "rev-parse", "HEAD"));

    // Your feedback starts from the latest main, and the fixed work is merged.
    await w.checks.feedback(b, "Use hello.");
    await w.settle(b);
    for (let i = 0; i < 3; i++) await w.look([b]);
    expect(w.get(b).state).toBe("done");
    expect(w.mainPasses(NAMES_CHECK)).toBe(true);
  });

  it("brings the base in, checks, pushes, and merges exactly that commit, one task after the other", async () => {
    const w = await world({ files: NAMES_FILES, seat: 'fs.writeFileSync(`use${id + 1}.txt`, "greet\\n"); say(end);', table: { autoMerge: true, checkCommand: NAMES_CHECK } });
    const ids = [w.add("One"), w.add("Two"), w.add("Three")];
    for (const id of ids) await w.work(id);
    for (let i = 0; i < 8 && ids.some((id) => w.get(id).state !== "done"); i++) await w.look(ids);
    expect(ids.map((id) => w.get(id).state)).toEqual(["done", "done", "done"]);
    expect(w.mainPasses(NAMES_CHECK)).toBe(true);
    // Three checks after the rounds, and one more for each task that found a newer main.
    expect(readFileSync(path.join(w.root, "data dir", "worktrees", String(w.tableId), "checked.log"), "utf8").trim().split("\n")).toHaveLength(5);
    expect(w.chair).toHaveLength(3);
    expect(w.log(ids[1] ?? 0)).toMatch(/Merged origin\/main into the branch with no conflicts and ran the check command on the two together: it passed/);
  });

  it("stops the recheck for your feedback, and for Stop", async () => {
    const w = await world({
      files: { "README.md": "# Demo\n", "check.mjs": 'import fs from "node:fs";\nif (fs.existsSync("slow.txt")) setTimeout(() => {}, 60_000);\n' },
      seat: OWN_FILE,
      table: { autoMerge: true, checkCommand: "node check.mjs" },
    });
    const id = w.add("Slow check");
    const t = await w.work(id);
    const before = git(w.folder(id), "rev-parse", "HEAD");
    w.gh.push("main", { "slow.txt": "slow\n" });
    await w.checks.tick();
    expect(w.checks.isChecking(id)).toBe(true);
    expect((await w.api("DELETE", `/tasks/${id}`)).status).toBe(409);
    expect((await w.api("POST", `/tasks/${id}/start`)).status).toBe(409);
    expect((await w.api("POST", `/tasks/${id}/stop`)).status).toBe(200);
    await w.settle(id);
    expect(w.get(id).state).toBe("review");
    expect(git(w.folder(id), "rev-parse", "HEAD")).toBe(before);
    expect(w.gh.head(t.branch ?? "")).toBe(before);
    // Stopped means stopped: the next look leaves it alone.
    await w.checks.tick();
    expect(w.checks.isChecking(id)).toBe(false);

    const other = w.add("Slow check too");
    updateTable(w.db, w.tableId, { checkCommand: null });
    await w.work(other);
    updateTable(w.db, w.tableId, { checkCommand: "node check.mjs" });
    w.gh.push("main", { "more.txt": "more\n" });
    await w.checks.tick();
    expect(w.checks.isChecking(other)).toBe(true);
    updateTable(w.db, w.tableId, { checkCommand: null });
    expect((await w.api("POST", `/tasks/${other}/feedback`, { text: "Please use blue." })).status).toBe(202);
    expect(await w.settle(other)).toMatchObject({ state: "review", round: 2 });
  });

  it("without a check command, GitHub's checks have to pass on the two together", async () => {
    const w = await world({ seat: OWN_FILE, table: { autoMerge: true } });
    const passed = { name: "test", status: "completed", conclusion: "success" };
    const known = new Set<string>();
    w.gh.ci = (sha) => (known.has(sha) ? [passed] : []);
    const id = w.add("Add a file");
    const t = await w.work(id);
    known.add(w.gh.head(t.branch ?? "") ?? "");
    w.gh.push("main", { "other.txt": "other\n" });
    await w.look([id]);
    const updated = w.gh.head(t.branch ?? "") ?? "";
    expect(known.has(updated)).toBe(false);
    // GitHub hasn't started on the new commit yet: that isn't "no checks".
    await w.look([id]);
    expect(w.get(id).state).toBe("review");
    known.add(updated);
    await w.look([id]);
    expect(w.get(id).state).toBe("done");
    expect(w.gh.mergedShas).toEqual([updated]);
  });

  it("with no check command and no GitHub checks, merges what merges cleanly and says that nothing tested the two together", async () => {
    const w = await world({ seat: OWN_FILE, table: { autoMerge: true } });
    const id = w.add("Add a file");
    await w.work(id);
    w.gh.push("main", { "other.txt": "other\n" });
    await w.look([id]);
    expect(w.get(id).state).toBe("done");
    expect(w.log(id)).toMatch(/nothing has tested the two together/);
  });
});

describe("an open pull request that goes into another branch than the table's base branch", () => {
  it("is what a task gets that started before the base branch was changed", async () => {
    const w = await world({ seat: `while (!fs.existsSync("../../../../go")) await sleep(20); ${OWN_FILE}`, table: { autoMerge: true } });
    git(w.origin, "branch", "develop", "main");
    w.gh.push("develop", { "unreleased.txt": "x\n" });
    const base = (b: string) => w.api("PATCH", `/tables/${w.tableId}`, { baseBranch: b });
    await base("develop");
    const id = w.add("One");
    w.starter.start(id);
    await vi.waitFor(() => expect(w.log(id)).toMatch(/Made branch rt\/1-one from origin\/develop/), { timeout: 60_000 });
    await base("main");
    writeFileSync(path.join(w.root, "go"), "");
    await w.settle(id);
    for (let i = 0; i < 2; i++) await w.look([id]);
    expect(w.gh.prs.map((p) => [p.base, p.merged])).toEqual([["develop", false]]);
    expect(w.mainFiles()).not.toContain("unreleased.txt");
    // Renamed on GitHub: it goes on with the one you pick next.
    git(w.origin, "branch", "-m", "develop", "next");
    w.gh.prs[0]!.base = "next";
    await base("next");
    expect(w.get(id).baseBranch).toBe("develop");
    await w.checks.feedback(id, "Again.");
    expect((await w.settle(id)).state).toBe("review");
    expect(w.get(id).baseBranch).toBe("next");
  });

  it("only gets its own base merged in, from a look and from feedback", async () => {
    const w = await world({ seat: OWN_FILE });
    git(w.origin, "branch", "develop", "main");
    w.gh.push("develop", { "unreleased.txt": "x\n" });
    const id = w.add("One");
    await w.work(id);
    const pr = w.gh.prs[0]!;
    expect((await w.api("PATCH", `/tables/${w.tableId}`, { baseBranch: "develop" })).status).toBe(200);
    const holds = (file: string) => sh(w.origin, "cat-file", "-e", `${pr.head}:${file}`).code === 0;

    w.gh.push("main", { "news.txt": "1\n" });
    pr.state2 = "behind";
    await w.look([id]);
    expect([holds("news.txt"), holds("unreleased.txt")]).toEqual([true, false]);

    w.gh.push("main", { "more.txt": "2\n" });
    await w.checks.feedback(id, "Again.");
    await w.settle(id);
    expect([holds("more.txt"), holds("unreleased.txt")]).toEqual([true, false]);
  });
});

describe("what the page is told about a pull request on GitHub", () => {
  it("follows it: checks, a review, a conflict, closed, open again", async () => {
    const w = await world({ seat: OWN_FILE });
    const id = w.add("Follow me");
    expect(await w.work(id)).toMatchObject({ state: "review", prState: "open" });
    const pr = w.gh.prs[0];
    if (!pr) throw new Error("no pull request");
    const now = async (state2: string, conclusion?: string | null) => {
      pr.state2 = state2;
      w.gh.ci = () => (conclusion === undefined ? [] : [{ name: "test", status: conclusion ? "completed" : "in_progress", conclusion }]);
      // The checks are read for the card only now and then: a new commit is always read.
      w.gh.push(pr.head, { "more.txt": `${state2} ${String(conclusion)}\n` });
      await w.look([id]);
      return w.get(id).prState;
    };
    expect(await now("unstable", null)).toBe("checks_running");
    expect(await now("unstable", "failure")).toBe("checks_failed");
    expect(await now("blocked", "success")).toBe("blocked");
    expect(await now("unknown")).toBe("blocked");
    expect(await now("clean")).toBe("open");

    Object.assign(pr, { state: "closed" });
    await w.look([id]);
    expect(w.get(id)).toMatchObject({ state: "review", prState: "closed" });
    Object.assign(pr, { state: "open" });
    await w.look([id]);
    expect(w.get(id).prState).toBe("open");
  });

  it("says that it conflicts when Roundtable leaves the conflict to you", async () => {
    const w = await world({ files: { "a.txt": "one\n" }, seat: 'fs.writeFileSync("a.txt", `mine ${round}\\n`); say(end);' });
    const id = w.add("Change a");
    await w.work(id);
    w.db.prepare("UPDATE tasks SET worktree_path = NULL WHERE id = ?").run(id);
    w.gh.push("main", { "a.txt": "theirs\n" });
    await w.look([id]);
    expect(w.get(id)).toMatchObject({ state: "review", prState: "conflicts" });
  });
});

describe("a conflict in a task that has no pull request yet", () => {
  it("isn't sent to GitHub, and your feedback names the files again", async () => {
    // Task 2 changes a file of task 1 and waits for it; after the merge the two conflict, and it leaves the markers.
    const seat = `fs.writeFileSync(path.join(process.cwd(), "..", "told-" + id + ".md"), task);
      if (id === 1) { fs.writeFileSync("a.txt", "one\\n"); say(end); }
      else if (round === 1) { fs.writeFileSync("a.txt", "two\\n"); say("Part.\\n\\n## Waiting on files\\n- a.txt: my line"); }
      else say(end);`;
    const w = await world({ files: { "a.txt": "zero\n" }, seat });
    const [one, two] = [w.add("One"), w.add("Two")];
    await w.work(one);
    expect(await w.work(two)).toMatchObject({ state: "todo", dependsOn: [one] });
    w.gh.merge(5);
    await w.look([one]);
    expect(await w.work(two)).toMatchObject({ state: "needs_you", prUrl: null });
    expect(w.log(two)).toMatch(/Send feedback to try again\./);
    expect(w.log(two)).not.toMatch(/on GitHub/);

    await w.checks.feedback(two, "Try again.");
    await w.settle(two);
    const told = readFileSync(path.join(w.folder(two), "..", `told-${two}.md`), "utf8");
    expect(told).toMatch(/Try again\.[\s\S]*merging origin\/main into this branch[\s\S]*- a\.txt/);
  });
});

describe("a task you moved to Done yourself", () => {
  const WAITS = 'if (id === 2 && round === 1) say("Rest done.\\n\\n## Waiting on files\\n- file-1.txt: a line for me"); else { fs.writeFileSync(`file-${id}.txt`, "x\\n"); fs.writeFileSync(path.join(process.cwd(), "..", `told-${id}.md`), task); say(end); }';

  it("isn't called merged, and a task that waited for it is told that the work may be missing", async () => {
    const w = await world({ seat: WAITS });
    const owner = w.add("Owns the file");
    await w.work(owner);
    const waiter = w.add("Needs the file");
    expect(await w.work(waiter)).toMatchObject({ state: "todo", dependsOn: [owner] });

    await w.api("PATCH", `/tasks/${owner}`, { state: "done" });
    await w.look([owner]);
    expect(w.log(waiter)).toMatch(/What it waited for is done, but main has no new change in file-1\.txt/);
    expect(listChecks(w.db, waiter)[0]?.feedback).toMatch(/Task 1 is done, but main has no new change in these files[\s\S]*- file-1\.txt: a line for me/);
    expect(w.get(owner)).toMatchObject({ state: "done", prState: "open" });

    // Merged on GitHub after all: the card follows.
    w.gh.merge(5);
    w.checks["lookedAt"].clear();
    await w.look([owner]);
    expect(w.get(owner)).toMatchObject({ state: "done", prState: "merged" });
  });
});

describe("a pull request you pointed at another branch on GitHub", () => {
  it("counts as merged once its work is in the base branch, and tasks that wait for it wait until then", async () => {
    const w = await world({ seat: OWN_FILE });
    git(w.repo, "push", "-q", "origin", "main:refs/heads/develop");
    const id = w.add("Footer");
    await w.work(id);
    Object.assign(w.gh.prs[0] ?? {}, { base: "develop" });
    await w.look([id]);
    expect(w.get(id)).toMatchObject({ state: "review", prState: "open", prBase: "develop" });

    w.gh.merge(5);
    await w.look([id]);
    await w.look([id]);
    expect(w.get(id)).toMatchObject({ state: "review", prState: "merged", prBase: "develop" });
    expect(w.log(id).split("\n").filter((l) => l.includes("was merged into develop, not main"))).toHaveLength(1);

    const dir = w.gh.clone();
    git(dir, "merge", "-q", "--no-ff", "-m", "develop into main", "origin/develop");
    git(dir, "push", "-q", "origin", "main");
    await w.look([id]);
    expect(w.get(id)).toMatchObject({ state: "done", prState: "merged", prBase: null });
  });
});

describe("a pull request merged on GitHub while its task is somewhere else than Review", () => {
  const failsRound2 = (_: string, n: number) => (n === 2 ? { pass: false, problems: ["Not blue"], feedback_for_seat: "Make it blue." } : { pass: true, problems: [], feedback_for_seat: "" });

  it("moves a task that waits in Needs you to Done when you merge what is there, and keeps the newer work", async () => {
    const w = await world({ seat: OWN_FILE, verdict: failsRound2, table: { maxRounds: 1 } });
    const id = w.add("Merge anyway");
    await w.work(id);
    await w.checks.feedback(id, "Make it blue.");
    expect((await w.settle(id)).state).toBe("needs_you");
    await sleep(20);
    w.gh.merge(5);
    await w.look([id]);
    expect(w.get(id).state).toBe("done");
    // Round 2's commit isn't in the pull request: the branch keeps it, and the log says so.
    const branch = w.get(id).branch ?? "?";
    expect(git(w.repo, "show", `${branch}:file-${id}.txt`)).toBe("round 2");
    expect(w.log(id)).toContain(`1 newer commit isn't in the pull request. The branch ${branch} in your project keeps it.`);
  });

  it("moves a Failed task and one that waits for a file to Done, and cleans up when nothing is left over", async () => {
    const w = await world({
      files: { "a.txt": "a\n" },
      seat: 'if (id === 1) { fs.writeFileSync("a.txt", "one\\n"); say(end); } else if (round === 1) { fs.writeFileSync(`file-${id}.txt`, "x\\n"); say(end); } else if (id === 2) crash(); else say("Part.\\n\\n## Waiting on files\\n- a.txt: add my line\\n\\n## For the team\\nok");',
    });
    const [owner, failed, waits] = [w.add("Owns a"), w.add("Fails"), w.add("Waits")];
    for (const id of [owner, failed, waits]) await w.work(id);
    await w.checks.feedback(failed, "More.");
    await w.checks.feedback(waits, "More.");
    expect((await w.settle(failed)).state).toBe("failed");
    expect((await w.settle(waits)).state).toBe("todo");
    await sleep(20);
    w.gh.merge(6);
    w.gh.merge(7);
    await w.look([failed, waits]);
    expect([w.get(failed).state, w.get(waits).state]).toEqual(["done", "done"]);
    expect(taskWorktree(w.db, failed).path).toBeNull();
  });

  it("a round that ends after the merge opens a new pull request with only the new work, on the latest base", async () => {
    const w = await world({
      files: { "page.txt": "title\n", "check.mjs": 'import fs from "node:fs";\nfs.appendFileSync("../checked.log", "x");\n' },
      seat: 'if (round === 2) while (!fs.existsSync("../../../../go")) await sleep(20); fs.writeFileSync("page.txt", round === 1 ? "title\\nfooter\\n" : "title\\nblue footer\\n"); say(end);',
      table: { checkCommand: "node check.mjs" },
    });
    const id = w.add("Add a footer");
    await w.work(id);
    await w.checks.feedback(id, "Make it blue.");
    w.gh.merge(5);
    w.gh.push("main", { "other.txt": "other\n" });
    await w.look([]);
    // A working task isn't Done: its new round isn't in main.
    expect(w.get(id).state).toBe("working");
    writeFileSync(path.join(w.root, "go"), "");
    const t = await w.settle(id);
    expect(t).toMatchObject({ state: "review", prUrl: "https://github.com/me/demo/pull/6" });
    expect(w.log(id)).toMatch(/Pull request #5 was merged on GitHub meanwhile/);
    expect(git(w.origin, "diff", "main", t.branch ?? "", "--stat")).toMatch(/^page\.txt \| 2 \+-\n 1 file changed/);
    // Round 1, round 2, and round 2 together with the latest main.
    expect(readFileSync(path.join(path.dirname(w.folder(id)), "checked.log"), "utf8")).toBe("xxx");
    expect(w.gh.merge(6)).toBe(true);
    await w.look([id]);
    expect(w.get(id).state).toBe("done");
    expect(git(w.origin, "show", "main:page.txt")).toBe("title\nblue footer");
  });

  it("a round that added nothing after the merge ends in Done, with no second pull request", async () => {
    const w = await world({ seat: 'if (round === 1) fs.writeFileSync("a.txt", "a\\n"); else while (!fs.existsSync("../../../../go")) await sleep(20); say(end);' });
    const id = w.add("Nothing more");
    await w.work(id);
    await w.checks.feedback(id, "Is that all?");
    w.gh.merge(5);
    writeFileSync(path.join(w.root, "go"), "");
    expect((await w.settle(id)).state).toBe("done");
    expect(w.gh.prs).toHaveLength(1);
  });

  it("newer work that conflicts with main waits for you, and your feedback gives the seat the files", async () => {
    const w = await world({
      files: { "page.txt": "title\n" },
      seat: 'if (round === 2) while (!fs.existsSync("../../../../go")) await sleep(20); fs.writeFileSync("page.txt", round === 1 ? "title\\nfooter\\n" : round === 2 ? "title\\nblue footer\\n" : "title\\nred and blue footer\\n"); fs.writeFileSync("seen.txt", task); say(end);',
    });
    const id = w.add("Add a footer");
    await w.work(id);
    await w.checks.feedback(id, "Make it blue.");
    w.gh.merge(5);
    w.gh.push("main", { "page.txt": "title\nred footer\n" });
    writeFileSync(path.join(w.root, "go"), "");
    const t = await w.settle(id);
    expect(t.state).toBe("needs_you");
    expect(w.gh.prs).toHaveLength(1);
    expect(git(w.folder(id), "status", "--porcelain")).toBe("");
    await w.checks.feedback(id, "Keep both colors.");
    expect(await w.settle(id)).toMatchObject({ state: "review", prUrl: "https://github.com/me/demo/pull/6" });
    expect(git(w.folder(id), "show", "HEAD:seen.txt")).toMatch(/- page\.txt/);
    expect(w.gh.merge(6)).toBe(true);
  });

  it("work that ended after the merge and didn't pass stays with you: approve it, or mark it done", async () => {
    const w = await world({ seat: 'if (round === 2) while (!fs.existsSync("../../../../go")) await sleep(20); fs.writeFileSync(`file-${id}.txt`, `round ${round}\\n`); say(end);', verdict: failsRound2, table: { maxRounds: 1 } });
    const [a, b] = [w.add("Approve it"), w.add("Drop it")];
    await w.work(a);
    await w.checks.feedback(a, "Make it blue.");
    w.gh.merge(5);
    writeFileSync(path.join(w.root, "go"), "");
    expect((await w.settle(a)).state).toBe("needs_you");
    await w.look([a]);
    expect(w.get(a).state).toBe("needs_you");
    expect(w.log(a)).toMatch(/Pull request #5 was merged on GitHub before this round ended/);
    expect(await w.checks.approve(a)).toMatchObject({ state: "review", prUrl: "https://github.com/me/demo/pull/6" });

    w.db.prepare("UPDATE tasks SET state = 'needs_you' WHERE id = ?").run(b);
    expect((await w.api("PATCH", `/tasks/${b}`, { state: "done" })).status).toBe(200);
    w.db.prepare("UPDATE tasks SET state = 'failed' WHERE id = ?").run(b);
    expect((await w.api("PATCH", `/tasks/${b}`, { state: "done" })).status).toBe(200);
  });
});

describe("the user's notes for everyone", () => {
  it("reach the seat and the Chair's check, also after many runs", async () => {
    const w = await world({ seat: 'fs.writeFileSync(`seen-${id}.txt`, context); say(end);' });
    addNote(w.db, { tableId: w.tableId, taskId: null, seat: null, text: "Never change anything in legacy/." });
    for (let i = 0; i < 12; i++) addNote(w.db, { tableId: w.tableId, taskId: null, seat: "claude", text: `Run ${i}.` });
    const id = w.add("Work");
    await w.work(id);
    expect(git(w.folder(id), "show", `HEAD:seen-${id}.txt`)).toContain("Never change anything in legacy/.");
    expect(w.chair[0]).toMatch(/# The user's notes for everyone\n[\s\S]*fail work that breaks one[\s\S]*- Never change anything in legacy\/\./i);
    expect(w.chair[0]?.split("# What the branch changes")[0]).not.toContain("Run 11.");
  });
});

describe("what the page is told about finished work", () => {
  const seat = 'if (id === 1) fs.writeFileSync("a.txt", "a\\n"); say(end);';

  it("tells a branch you merge yourself from a task that changed nothing, with and without GitHub", async () => {
    const local = await world({ seat, remote: false });
    const [code, answer] = [local.add("Code"), local.add("Question")];
    expect(await local.work(code)).toMatchObject({ state: "review", prUrl: null, result: "local" });
    expect(await local.work(answer)).toMatchObject({ state: "review", prUrl: null, result: "nothing" });

    const noGh = await world({ seat, gh: false });
    expect(await noGh.work(noGh.add("Code"))).toMatchObject({ state: "review", prUrl: null, result: "pushed" });
    const github = await world({ seat });
    const id = github.add("Code");
    expect(await github.work(id)).toMatchObject({ prUrl: "https://github.com/me/demo/pull/5", result: "pr" });
    // Another round starts: nothing is finished until it is pushed again.
    github.gh.before = () => sleep(100);
    void github.checks.feedback(id, "More.");
    await vi.waitFor(() => expect(github.get(id).state).toBe("working"), { timeout: 60_000 });
    expect(github.get(id).result).toBeNull();
    await github.settle(id);
  });

  it("reads it from the files that changed for tasks finished before it was saved", async () => {
    const w = await world({ seat, remote: false });
    const [code, answer] = [w.add("Code"), w.add("Question")];
    await w.work(code);
    await w.work(answer);
    w.db.prepare("UPDATE tasks SET result = NULL").run();
    expect([w.get(code).result, w.get(answer).result]).toEqual(["local", "nothing"]);
    w.db.prepare("UPDATE tasks SET state = 'needs_you'").run();
    expect(w.get(code).result).toBeNull();
  });
});
