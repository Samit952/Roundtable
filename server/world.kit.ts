// A small throwaway world for tests of what goes to GitHub: real git with a bare repo
// as origin, a scripted seat (a line of JavaScript per run), a Chair that passes
// everything unless told otherwise, and a made-up `gh`. Nothing leaves the temp folder.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { CheckItem, SeatId, TaskInfo } from "../shared/types.js";
import { CheckLoop } from "./chair/check.js";
import type { ChairCall } from "./chair/runner.js";
import { openDb } from "./db/index.js";
import { listRunEvents, listRuns, taskWorktree } from "./db/runs.js";
import { createTable, updateTable } from "./db/tables.js";
import { createTask, getTask } from "./db/tasks.js";
import { EventBus } from "./events.js";
import type { GhRunner } from "./git/github.js";
import { RunManager, type RunManagerOptions } from "./runs/manager.js";
import { makeStarter } from "./runs/starter.js";
import { SetupWatch } from "./seats/setup.js";
import { LimitService } from "./usage/limits.js";
import { UsageService } from "./usage/service.js";

export function git(cwd: string, ...args: string[]): string {
  const r = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
}

/** A repo with one commit on main, pushed to a bare origin beside it. */
export function makeRepo(root: string, files: Record<string, string> = {}): { repo: string; origin: string } {
  const origin = path.join(root, "origin.git");
  const repo = path.join(root, "Demo Site");
  spawnSync("git", ["init", "-q", "--bare", "-b", "main", origin]);
  spawnSync("git", ["init", "-q", "-b", "main", repo]);
  for (const [k, v] of [["user.name", "Test"], ["user.email", "test@example.com"], ["core.autocrlf", "false"]] as const) git(repo, "config", k, v);
  for (const [f, text] of Object.entries({ "README.md": "# Demo\n", ...files })) {
    mkdirSync(path.dirname(path.join(repo, f)), { recursive: true });
    writeFileSync(path.join(repo, f), text);
  }
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "init");
  git(repo, "remote", "add", "origin", origin);
  git(repo, "push", "-q", "-u", "origin", "main");
  return { repo, origin };
}

const SEAT_START = `import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
const sh = (...a) => execFileSync("git", a, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
const put = (f, text) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
const task = fs.readFileSync(".roundtable/TASK.md", "utf8");
void sh; void put; void task; void spawnSync;
console.log(JSON.stringify({ type: "system", subtype: "init", session_id: "s1" }));
`;
const SEAT_END = `
console.log(JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "Done.\\n\\n## For the team\\nDone.", num_turns: 1, session_id: "s1" }));
`;

export function world(o: { checkCommand?: string; files?: Record<string, string>; maxRounds?: number; github?: string | null; installFirst?: boolean; runs?: Partial<RunManagerOptions> } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), "rt world "));
  const { repo, origin } = makeRepo(root, o.files);
  const dataDir = path.join(root, "data dir");
  const db = openDb(":memory:");
  const bus = new EventBus();
  const seatFile = path.join(root, "seat.mjs");
  const seat = (js: string) => writeFileSync(seatFile, SEAT_START + js + SEAT_END);
  seat("");
  const runs = new RunManager(db, bus, { dataDir, findClaude: () => ({ file: process.execPath, prefixArgs: [seatFile] }), findAgy: () => null, findCodex: () => null, publishDelayMs: 5, ...o.runs });
  /** What the Chair was asked, and its answers in order (the last one repeats). */
  const asked: string[] = [];
  const answers: object[] = [{ pass: true, problems: [], feedback_for_seat: "" }];
  /** Set `error` to have the Chair fail with it. */
  const chair: { error: string | null } = { error: null };
  const call: ChairCall = (r) => {
    asked.push(r.input);
    if (chair.error !== null) return Promise.resolve({ ok: false, error: chair.error });
    return Promise.resolve({ ok: true, text: JSON.stringify(answers[Math.min(asked.length, answers.length) - 1]) });
  };
  const prs: { number: number; title: string; head: string; base: string; html_url: string; state: string; merged: boolean; body?: string; /** Where a merged one stays. */ sha?: string }[] = [];
  const said = (v: unknown) => ({ code: 0, stdout: JSON.stringify(v), stderr: "", timedOut: false });
  /** `ask` runs before each call to `gh`. `fail`: calls (like "GET repos/me/demo/pulls/1") that GitHub answers with a 502. `answer`: your own answer to a call, a text being an error. */
  const github: { mergeable: string; ask?: (args: string[]) => unknown; fail?: (call: string) => boolean; answer?: (call: string, args: string[]) => object | string | undefined } = { mergeable: "clean" };
  const gh: GhRunner = async (args) => {
    await github.ask?.(args);
    const at = args.find((a) => a.startsWith("repos/")) ?? "";
    const call_ = `${args.includes("-X") ? args[args.indexOf("-X") + 1] : "GET"} ${at}`;
    const own = github.answer?.(call_, args);
    if (own !== undefined) return typeof own === "string" ? { code: 1, stdout: "", stderr: own, timedOut: false } : said(own);
    if (github.fail?.(call_)) return { code: 1, stdout: "", stderr: "gh: Server Error (HTTP 502)", timedOut: false };
    const view = (p: (typeof prs)[number]) => ({ ...p, head: { sha: p.sha ?? git(origin, "rev-parse", p.head) } });
    const list = /pulls\?state=(open|all)&(?:.*&)?head=[^:]+:(.+)$/.exec(at);
    if (list) return said(prs.filter((p) => p.head === list[2] && (p.state === "open" || list[1] === "all")).reverse().map(view));
    if (/\/pulls$/.test(at)) {
      const body = JSON.parse(readFileSync(args.at(-1) ?? "", "utf8")) as { head: string; base: string; title: string; body: string };
      const number = prs.length + 1;
      prs.push({ number, title: body.title, body: body.body, head: body.head, base: body.base, html_url: `https://github.com/me/demo/pull/${number}`, state: "open", merged: false });
      return said(prs.at(-1));
    }
    if (/\/pulls\/\d+\/reviews\?/.test(at)) return said([]);
    const one = prs[Number(/\/pulls\/(\d+)$/.exec(at)?.[1] ?? 0) - 1];
    if (one && call_.startsWith("PATCH")) Object.assign(one, JSON.parse(readFileSync(args.at(-1) ?? "", "utf8")));
    if (one) return said({ ...view(one), mergeable_state: github.mergeable });
    return { code: 1, stdout: "", stderr: "not here", timedOut: false };
  };
  const checks = new CheckLoop(db, bus, runs, { dataDir, call, gh, ciWaitMs: 0 });
  /** The setup list says every AI is fine, except what a test puts in `found`. */
  const found: Partial<Record<SeatId, Partial<CheckItem>>> = {};
  const setup = new SetupWatch((id) => Promise.resolve({ id, label: id, optional: false, status: "ok", detail: "", ...found[id] }));
  const usage = new UsageService(db, bus, { readAgy: () => Promise.resolve(null), codexSessionsDir: null, setup });
  const limits = new LimitService(db, bus, usage, { intervalMs: 0 });
  const starter = makeStarter(runs, checks, limits);
  checks.attach(starter);
  const tableId = createTable(db, { root: repo, githubRepo: o.github === undefined ? "me/demo" : o.github, baseBranch: "main" }, "Demo Site").table.id;
  updateTable(db, tableId, { checkCommand: o.checkCommand ?? null, installFirst: o.installFirst ?? false, maxRounds: o.maxRounds ?? 3 });

  const get = (id: number) => getTask(db, id) as TaskInfo;
  const settle = async (id: number): Promise<TaskInfo> => {
    const until = Date.now() + 90_000;
    for (;;) {
      await runs.whenDone(id);
      await checks.whenDone(id);
      const t = get(id);
      if (t.state !== "working" && t.state !== "checking" && !runs.isActive(id) && !checks.isChecking(id)) return t;
      if (Date.now() > until) throw new Error(`still ${t.state}`);
      await new Promise((r) => setTimeout(r, 20));
    }
  };
  return {
    root, repo, origin, dataDir, db, bus, runs, checks, found, setup, limits, starter, tableId, asked, answers, chair, call, gh, prs, github, seat, get, settle,
    task: (title: string) => createTask(db, { tableId, title, details: "", seat: "claude", acceptance: [], dependsOn: [] }),
    /** Runs a task to its next stop with this seat script. */
    run: (id: number, js: string) => (seat(js), starter.start(id), settle(id)),
    log: (id: number) => listRuns(db, id).reverse().flatMap((r) => listRunEvents(db, r.id)).map((e) => ("text" in e ? e.text : "")).join("\n"),
    folder: (id: number) => taskWorktree(db, id).path ?? "",
    /** Every file name in every commit of a branch on "GitHub". */
    published: (branch: string) => git(origin, "log", "--format=", "--name-only", branch).split("\n").filter(Boolean),
    close: () => {
      checks.shutdown();
      runs.shutdown();
      db.close();
      rmSync(root, { recursive: true, force: true });
    },
  };
}
