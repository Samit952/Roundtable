import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Database } from "better-sqlite3";
import { openDb } from "../db/index.js";
import { createTable, getTable, setGithubRepo, updateTable } from "../db/tables.js";
import { createTask, deleteTask, getTask, listTasks } from "../db/tasks.js";
import { EventBus } from "../events.js";
import type { RunResult } from "../system/which.js";
import { IssueSync, MADE_BY, issueBody, seatFromLabels } from "./issues.js";
import type { GhRunner } from "./github.js";

type Call = { args: string[]; body: Record<string, unknown> | null };

let db: Database;
let bus: EventBus;
let dir: string;
let calls: Call[];
let openIssues: Record<string, unknown>[];
let failLabels: boolean;
let nextNumber: number;
let sync: IssueSync;
let tableId: number;

const ok = (data: unknown): RunResult => ({ code: 0, stdout: JSON.stringify(data), stderr: "", timedOut: false });

const fakeGh: GhRunner = async (args) => {
  const i = args.indexOf("--input");
  const body = i >= 0 ? (JSON.parse(readFileSync(args[i + 1] as string, "utf8")) as Record<string, unknown>) : null;
  calls.push({ args, body });
  const endpoint = args.find((a) => a.startsWith("repos/")) ?? "";
  if (endpoint.startsWith("repos/o/r/labels?")) {
    if (failLabels) return { code: 1, stdout: "", stderr: "HTTP 401: Bad credentials", timedOut: false };
    return ok([{ name: "roundtable" }, { name: "bug" }]);
  }
  if (endpoint === "repos/o/r/labels") return ok({});
  if (endpoint === "repos/o/r/issues" && args.includes("POST")) {
    const n = nextNumber++;
    return ok({ number: n, html_url: `https://github.com/o/r/issues/${n}` });
  }
  if (endpoint.startsWith("repos/o/r/issues?")) return ok(openIssues);
  return ok({});
};

beforeEach(() => {
  db = openDb(":memory:");
  bus = new EventBus();
  dir = mkdtempSync(path.join(tmpdir(), "rt-issues-"));
  calls = [];
  openIssues = [];
  failLabels = false;
  nextNumber = 40;
  tableId = createTable(db, { root: "C:/Code/Site", githubRepo: "o/r", baseBranch: "main" }, "Site").table.id;
  updateTable(db, tableId, { issuesSync: true });
  sync = new IssueSync(db, bus, { gh: fakeGh, dataDir: dir, intervalMs: 0, log: () => undefined });
});
afterEach(() => {
  sync.stop();
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

const task = (title = "Fix the header", seat: "claude" | null = "claude") =>
  createTask(db, { tableId, title, details: "The logo overlaps. API_KEY=abcdef123456", seat, acceptance: ["Logo fits"], dependsOn: [] });

describe("titles", () => {
  it("opens an issue with a clean title, and imports one with a clean title", async () => {
    const key = `sk-ant-api03-${"FaKe0123456789".repeat(3)}`;
    await sync.sync(tableId);
    task(`Use ${key} here`);
    openIssues = [{ number: 9, html_url: "https://github.com/o/r/issues/9", title: `${"long words ".repeat(17)}${key}`, body: "", labels: [], author_association: "OWNER" }];
    await sync.sync(tableId);
    const opened = calls.find((c) => c.args.includes("repos/o/r/issues") && c.args.includes("POST"));
    expect(opened?.body?.title).toBe("Use [hidden] here");
    expect(listTasks(db, tableId).map((t) => t.title).join("\n")).not.toContain("sk-ant");
  });
});

describe("pieces", () => {
  it("reads a seat label", () => {
    expect(seatFromLabels([{ name: "roundtable" }, { name: "seat:agy" }])).toBe("agy");
    expect(seatFromLabels(["Seat: Codex"])).toBe("codex");
    expect(seatFromLabels([{ name: "seat:gemini" }])).toBeNull();
  });

  it("writes the issue body with the done-when list, secrets hidden", () => {
    const body = issueBody(task());
    expect(body).toContain("- [ ] Logo fits");
    expect(body).toContain(MADE_BY);
    expect(body).not.toContain("abcdef123456");
  });
});

describe("a project's setting", () => {
  it("starts off, and stays as you set it when the folder is connected again", async () => {
    const repo = { root: "C:/Code/New", githubRepo: "o/new", baseBranch: "main" };
    const added = createTable(db, repo, "New").table;
    expect(added.issuesSync).toBe(false);
    createTask(db, { tableId: added.id, title: "Private plan", details: "", seat: null, acceptance: [], dependsOn: [] });
    await sync.syncAll();
    expect(calls.filter((c) => c.args.some((a) => a.includes("o/new")))).toHaveLength(0);
    updateTable(db, added.id, { issuesSync: true });
    expect(createTable(db, repo, "New").table.issuesSync).toBe(true);
  });

  it("is off when an older local project gets its first GitHub address", () => {
    const id = createTable(db, { root: "C:/Code/Local", githubRepo: null, baseBranch: "main" }, "Local").table.id;
    db.prepare("UPDATE tables SET issues_sync = 1 WHERE id = ?").run(id);
    setGithubRepo(db, id, "o/local");
    expect(getTable(db, id)?.issuesSync).toBe(false);
    // A project that moves on GitHub keeps its setting.
    setGithubRepo(db, tableId, "o/moved");
    expect(getTable(db, tableId)?.issuesSync).toBe(true);
  });
});

describe("the sync", () => {
  it("makes the missing labels, opens an issue for a new task and links it on the card", async () => {
    const t = task();
    await sync.sync(tableId);
    const made = calls.filter((c) => c.args.includes("repos/o/r/labels")).map((c) => c.body?.name);
    expect(made).toEqual(["seat:claude", "seat:agy", "seat:codex"]);
    const open = calls.find((c) => c.args.includes("repos/o/r/issues") && c.args.includes("POST"));
    expect(open?.body).toMatchObject({ title: "Fix the header", labels: ["roundtable", "seat:claude"] });
    expect(open?.args.join(" ")).not.toContain("Fix the header"); // the text goes through a file
    expect(getTask(db, t.id)?.issueUrl).toBe("https://github.com/o/r/issues/40");
    calls = [];
    await sync.sync(tableId, { importIssues: false });
    expect(calls).toHaveLength(0); // labels are known and nothing new to open
  });

  it("leaves tasks made before the sync started alone", async () => {
    const old = task("Old task");
    db.prepare("UPDATE tasks SET created_at = '2020-01-01T00:00:00.000Z' WHERE id = ?").run(old.id);
    await sync.sync(tableId);
    expect(getTask(db, old.id)?.issueUrl).toBeNull();
  });

  it("closes the issue with the PR link when the task is done", async () => {
    const t = task();
    await sync.sync(tableId);
    db.prepare("UPDATE tasks SET state = 'done', pr_url = 'https://github.com/o/r/pull/7' WHERE id = ?").run(t.id);
    calls = [];
    await sync.sync(tableId, { importIssues: false });
    expect(calls.map((c) => [c.args[2], c.args[3], c.body])).toEqual([
      ["POST", "repos/o/r/issues/40/comments", { body: "Done in https://github.com/o/r/pull/7" }],
      ["PATCH", "repos/o/r/issues/40", { state: "closed", state_reason: "completed" }],
    ]);
    calls = [];
    await sync.sync(tableId, { importIssues: false });
    expect(calls).toHaveLength(0);
  });

  it("imports labeled issues from people with a say in the repo, queued when they name a seat", async () => {
    openIssues = [
      { number: 5, html_url: "https://github.com/o/r/issues/5", title: "Add dark mode", body: "Please.", labels: [{ name: "roundtable" }, { name: "seat:claude" }], author_association: "OWNER" },
      { number: 6, html_url: "https://github.com/o/r/issues/6", title: "Tidy CSS", body: "", labels: [{ name: "roundtable" }], author_association: "COLLABORATOR" },
      { number: 7, html_url: "https://github.com/o/r/issues/7", title: "Stranger", body: "", labels: [{ name: "roundtable" }], author_association: "NONE" },
      { number: 8, html_url: "https://github.com/o/r/pull/8", title: "A PR", body: "", labels: [], author_association: "OWNER", pull_request: {} },
      { number: 9, html_url: "https://github.com/o/r/issues/9", title: "Ours", body: `x\n${MADE_BY}.`, labels: [], author_association: "OWNER" },
    ];
    await sync.sync(tableId);
    const tasks = listTasks(db, tableId);
    expect(tasks.map((t) => [t.title, t.seat, t.queued, t.issueUrl])).toEqual([
      ["Add dark mode", "claude", true, "https://github.com/o/r/issues/5"],
      ["Tidy CSS", null, false, "https://github.com/o/r/issues/6"],
    ]);
    expect(tasks[0]?.details).toBe("Please.\n\nFrom GitHub issue #5.");
    // Imported issues already have a link, so they aren't opened again, and a deleted task's issue stays known.
    deleteTask(db, tasks[1]!.id);
    await sync.sync(tableId);
    expect(listTasks(db, tableId)).toHaveLength(1);
    expect(calls.filter((c) => c.args.includes("POST") && c.args.includes("repos/o/r/issues"))).toHaveLength(0);
  });

  it("saves a failure as the table's warning, then clears it", async () => {
    failLabels = true;
    task();
    await sync.sync(tableId);
    expect(getTable(db, tableId)?.issuesError).toBe("HTTP 401: Bad credentials");
    failLabels = false;
    await sync.sync(tableId);
    expect(getTable(db, tableId)?.issuesError).toBeNull();
  });

  it("does nothing when it's off or the table has no GitHub remote", async () => {
    updateTable(db, tableId, { issuesSync: false });
    task();
    await sync.sync(tableId);
    const local = createTable(db, { root: "C:/Code/Local", githubRepo: null, baseBranch: "main" }, "Local").table.id;
    await sync.sync(local);
    expect(calls).toHaveLength(0);
  });
});
