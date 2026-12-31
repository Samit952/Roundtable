import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Database } from "better-sqlite3";
import { openDb } from "../db/index.js";
import { createTable, getTable, setGithubRepo, updateTable } from "../db/tables.js";
import { createTask, deleteTask, getTask, listTasks, updateTask } from "../db/tasks.js";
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
/** What GitHub says no to: the first argument that matches gets this answer. */
let refuse: [RegExp, string][];
let sync: IssueSync;
let tableId: number;

const ok = (data: unknown): RunResult => ({ code: 0, stdout: JSON.stringify(data), stderr: "", timedOut: false });

const fakeGh: GhRunner = async (args) => {
  const i = args.indexOf("--input");
  const body = i >= 0 ? (JSON.parse(readFileSync(args[i + 1] as string, "utf8")) as Record<string, unknown>) : null;
  calls.push({ args, body });
  const endpoint = args.find((a) => a.startsWith("repos/")) ?? "";
  const no = refuse.find(([at]) => at.test(`${args.includes("--input") ? args[2] : "GET"} ${endpoint} ${String(body?.title ?? "")}`));
  if (no) return { code: 1, stdout: "", stderr: `gh: ${no[1]}`, timedOut: false };
  if (endpoint.startsWith("repos/o/r/labels?")) {
    if (failLabels) return { code: 1, stdout: "", stderr: "HTTP 401: Bad credentials", timedOut: false };
    return ok([{ name: "roundtable" }, { name: "bug" }]);
  }
  if (endpoint === "repos/o/r/labels") return ok({});
  if (endpoint === "repos/o/r/issues" && args.includes("POST")) {
    const n = nextNumber++;
    return ok({ number: n, html_url: `https://github.com/o/r/issues/${n}` });
  }
  if (endpoint.startsWith("repos/o/r/issues?")) {
    const [size, page] = [/per_page=(\d+)/, /[?&]page=(\d+)/].map((r) => Number(r.exec(endpoint)?.[1] ?? 1)) as [number, number];
    return ok(openIssues.slice((page - 1) * size, page * size));
  }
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
  refuse = [];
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

describe("labels", () => {
  it("goes on when GitHub has a label already that its first 100 don't show", async () => {
    refuse = [[/^POST repos\/o\/r\/labels /, "Validation Failed (HTTP 422)"]];
    await sync.sync(tableId);
    task();
    await sync.sync(tableId);
    expect(getTable(db, tableId)?.issuesError).toBeNull();
    expect(listTasks(db, tableId)[0]?.issueUrl).toContain("/issues/40");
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

  it("doesn't merge by itself from the first GitHub address on, when it was turned on before", () => {
    const id = createTable(db, { root: "C:/Code/Local", githubRepo: null, baseBranch: "main" }, "Local").table.id;
    updateTable(db, id, { autoMerge: true });
    setGithubRepo(db, id, "o/local");
    expect(getTable(db, id)?.autoMerge).toBe(false);
    updateTable(db, id, { autoMerge: true });
    setGithubRepo(db, id, "o/moved");
    expect(getTable(db, id)?.autoMerge).toBe(true);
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
    expect(made).toEqual(["roundtable:taken", "seat:claude", "seat:agy", "seat:codex"]);
    const open = calls.find((c) => c.args.includes("repos/o/r/issues") && c.args.includes("POST"));
    expect(open?.body).toMatchObject({ title: "Fix the header", labels: ["roundtable", "seat:claude"] });
    expect(open?.args.join(" ")).not.toContain("Fix the header"); // the text goes through a file
    expect(getTask(db, t.id)).toMatchObject({ issueUrl: "https://github.com/o/r/issues/40", fromIssue: false });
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
    db.prepare("UPDATE tasks SET state = 'done', pr_url = 'https://github.com/o/r/pull/7', pr_state = 'merged' WHERE id = ?").run(t.id);
    calls = [];
    await sync.sync(tableId, { importIssues: false });
    expect(calls.map((c) => [c.args[2], c.args[3], c.body])).toEqual([
      ["PATCH", "repos/o/r/issues/40", { state: "closed", state_reason: "completed" }],
      ["POST", "repos/o/r/issues/40/comments", { body: "Done in https://github.com/o/r/pull/7" }],
    ]);
    calls = [];
    await sync.sync(tableId, { importIssues: false });
    expect(calls).toHaveLength(0);
  });

  it("says 'Done in' a pull request only when that was merged", async () => {
    const t = task();
    await sync.sync(tableId);
    db.prepare("UPDATE tasks SET state = 'done', pr_url = 'https://github.com/o/r/pull/7', pr_state = 'closed' WHERE id = ?").run(t.id);
    calls = [];
    await sync.sync(tableId, { importIssues: false });
    expect(calls[1]?.body).toEqual({ body: "Marked done in Roundtable. Its pull request: https://github.com/o/r/pull/7" });
  });

  it("imports labeled issues from people with a say in the repo, queued when they name a seat", async () => {
    openIssues = [
      { number: 5, html_url: "https://github.com/o/r/issues/5", title: "Add dark mode", body: "Please.", labels: [{ name: "roundtable" }, { name: "seat:claude" }], author_association: "OWNER" },
      { number: 6, html_url: "https://github.com/o/r/issues/6", title: "Tidy CSS", body: "", labels: [{ name: "roundtable" }], author_association: "COLLABORATOR" },
      { number: 7, html_url: "https://github.com/o/r/issues/7", title: "Stranger", body: "", labels: [{ name: "roundtable" }], author_association: "NONE" },
      { number: 8, html_url: "https://github.com/o/r/pull/8", title: "A PR", body: "", labels: [], author_association: "OWNER", pull_request: {} },
      { number: 9, html_url: "https://github.com/o/r/issues/9", title: "Ours", body: `x\n${MADE_BY}. This issue closes by itself when the task is done.`, labels: [], author_association: "OWNER" },
    ];
    await sync.sync(tableId);
    const tasks = listTasks(db, tableId);
    expect(tasks.map((t) => [t.title, t.seat, t.queued, t.issueUrl])).toEqual([
      ["Add dark mode", "claude", true, "https://github.com/o/r/issues/5"],
      ["Tidy CSS", null, false, "https://github.com/o/r/issues/6"],
    ]);
    expect(tasks[0]?.fromIssue).toBe(true);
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
    expect(getTable(db, tableId)?.issuesError).toBe("The GitHub CLI is signed out. Run gh auth login in a terminal");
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

/** An issue as GitHub lists it, from the project's owner. */
const issue = (number: number, title: string, labels: string[] = [], body = "") => ({ number, html_url: `https://github.com/o/r/issues/${number}`, title, body, labels: ["roundtable", ...labels].map((name) => ({ name })), author_association: "OWNER" });

describe("one issue GitHub says no to", () => {
  const done = (id: number) => db.prepare("UPDATE tasks SET state = 'done' WHERE id = ?").run(id);
  const posts = (what: string) => calls.filter((c) => c.args.includes("POST") && c.args.some((a) => a.endsWith(what)));

  it("counts as closed when it was deleted, and the import goes on", async () => {
    const [a, b] = [task("One"), task("Two")];
    await sync.sync(tableId);
    done(a.id);
    done(b.id);
    refuse = [[/issues\/40\b/, "This issue was deleted (HTTP 410)"], [/issues\/41\b/, "Not Found (HTTP 404)"]];
    openIssues = [issue(50, "New from the phone")];
    await sync.sync(tableId);
    expect(listTasks(db, tableId).map((t) => t.title)).toContain("New from the phone");
    expect(getTable(db, tableId)?.issuesError).toBeNull();
    calls = [];
    await sync.sync(tableId, { importIssues: false });
    expect(posts("/comments")).toHaveLength(0);
  });

  it("gets one comment, however often closing it has to be tried", async () => {
    const t = task();
    await sync.sync(tableId);
    done(t.id);
    refuse = [[/PATCH .*issues\/40 /, "Server Error (HTTP 500)"]];
    for (let i = 0; i < 3; i++) await sync.sync(tableId);
    refuse = [];
    for (let i = 0; i < 2; i++) await sync.sync(tableId);
    expect(posts("/comments")).toHaveLength(1);
  });

  it("is named in the warning and tried again, while the others go on", async () => {
    const [a, b] = [task("Refused"), task("Fine")];
    refuse = [[/issues Refused/, "Validation Failed (HTTP 422)"], [/issues\/51\/labels/, "Must have admin rights (HTTP 403)"]];
    openIssues = [issue(51, "Not markable"), issue(52, "Markable")];
    await sync.sync(tableId);
    expect(getTask(db, b.id)?.issueUrl).toBeTruthy();
    expect(getTask(db, a.id)?.issueUrl).toBeNull();
    expect(listTasks(db, tableId).map((t) => t.title)).toEqual(["Refused", "Fine", "Markable"]);
    expect(getTable(db, tableId)?.issuesError).toBe(`No issue for task ${a.id}: gh: Validation Failed (HTTP 422)`);
    refuse = [];
    await sync.sync(tableId);
    expect(getTask(db, a.id)?.issueUrl).toBeTruthy();
    expect(getTable(db, tableId)?.issuesError).toBeNull();
  });

  it("ends the pass when it isn't about one issue", async () => {
    task("One");
    task("Two");
    refuse = [[/POST repos\/o\/r\/issues /, "API rate limit exceeded (HTTP 403)"]];
    await sync.sync(tableId);
    expect(calls.filter((c) => c.body?.title)).toHaveLength(1);
    // A project you can't see right now doesn't make its issues deleted ones.
    refuse = [];
    await sync.sync(tableId);
    done(listTasks(db, tableId)[0]!.id);
    refuse = [[/issues\/4\d\b|r $/, "Not Found (HTTP 404)"]];
    await sync.sync(tableId);
    expect(getTable(db, tableId)?.issuesError).toContain("couldn't be closed");
  });
});

describe("a problem that stops the sync", () => {
  it("is said in plain words", async () => {
    const said = async (stderr: string) => {
      refuse = [[/labels\?/, stderr]];
      await sync.sync(tableId);
      return getTable(db, tableId)?.issuesError;
    };
    expect(await said("To get started with GitHub CLI, please run:  gh auth login\nAlternatively, populate the GH_TOKEN environment variable with a GitHub API authentication token.")).toBe("The GitHub CLI is signed out. Run gh auth login in a terminal");
    expect(await said("Bad credentials (HTTP 401)")).toBe("The GitHub CLI is signed out. Run gh auth login in a terminal");
    expect(await said("API rate limit exceeded for user ID 1. (HTTP 403)")).toBe("GitHub's limit of requests per hour is used up. It goes on by itself");
    expect(await said("error connecting to api.github.com\ncheck your internet connection or https://githubstatus.com")).toContain("error connecting to api.github.com check your internet connection");
    const missing = new IssueSync(db, bus, { gh: () => Promise.resolve({ code: null, stdout: "", stderr: "", timedOut: false, error: "gh isn't installed" }), dataDir: dir, intervalMs: 0, log: () => undefined });
    await missing.sync(tableId);
    expect(getTable(db, tableId)?.issuesError).toBe("The GitHub CLI isn't installed");
  });

  it("leaves an issue open to be closed later while Issues are off on GitHub", async () => {
    const t = task();
    await sync.sync(tableId);
    db.prepare("UPDATE tasks SET state = 'done' WHERE id = ?").run(t.id);
    refuse = [[/issues\/40\b/, "Issues has been disabled in this repository. (HTTP 410)"]];
    await sync.sync(tableId);
    expect(getTable(db, tableId)?.issuesError).toContain("Issue #40 couldn't be closed");
    refuse = [];
    calls = [];
    await sync.sync(tableId);
    expect(calls.filter((c) => c.args.includes("PATCH"))).toHaveLength(1);
    expect(getTable(db, tableId)?.issuesError).toBeNull();
  });
});

describe("a project whose address on GitHub changed", () => {
  const theirs = (url: string, number: number) => ({ number, html_url: `https://github.com/${url}/issues/${number}`, title: `Theirs ${number}`, body: "", labels: [], author_association: "OWNER" });
  /** GitHub knows it as o/new. `renamed`: o/r is its old name, else o/r is another project. */
  const at = (renamed: boolean): IssueSync =>
    new IssueSync(db, bus, { gh: (args, cwd) => {
      const i = args.findIndex((a) => a.startsWith("repos/"));
      if (args[i] === "repos/o/new" || args[i] === "repos/o/r") return Promise.resolve(ok({ full_name: renamed ? "o/new" : args[i]?.slice(6) }));
      return fakeGh!(args.map((a) => a.replace("repos/o/new", "repos/o/r")), cwd);
    }, dataDir: dir, intervalMs: 0, log: () => undefined });

  it("still closes the issues from before a new name, and takes none in a second time", async () => {
    const t = task();
    openIssues = [theirs("o/r", 9)];
    await sync.sync(tableId);
    setGithubRepo(db, tableId, "o/new");
    db.prepare("UPDATE tasks SET state = 'done' WHERE id = ?").run(t.id);
    openIssues = [theirs("o/new", 9)];
    calls = [];
    await at(true).sync(tableId);
    expect(calls.filter((c) => c.args.includes("PATCH")).map((c) => c.args[3])).toEqual(["repos/o/r/issues/40"]);
    expect(listTasks(db, tableId)).toHaveLength(2);
  });

  it("takes in an issue of another project although its number is known, and closes none there", async () => {
    const t = task();
    await sync.sync(tableId);
    setGithubRepo(db, tableId, "o/new");
    db.prepare("UPDATE tasks SET state = 'done' WHERE id = ?").run(t.id);
    openIssues = [theirs("o/new", 40)];
    calls = [];
    const moved = at(false);
    for (let i = 0; i < 2; i++) await moved.sync(tableId);
    expect(calls.filter((c) => c.args.includes("PATCH"))).toHaveLength(0);
    expect(listTasks(db, tableId).map((x) => x.title)).toEqual(["Fix the header", "Theirs 40"]);
  });
});

describe("what you do while a sync is going", () => {
  /** Runs `act` when GitHub gets this task's issue. */
  const when = (title: string, act: () => void) => new IssueSync(db, bus, { gh: async (args, cwd) => {
    const r = await fakeGh!(args, cwd);
    if (calls.at(-1)?.body?.title === title) act();
    return r;
  }, dataDir: dir, intervalMs: 0, log: () => undefined });
  const sent = () => calls.filter((c) => c.args.includes("repos/o/r/issues") && c.args.includes("POST")).map((c) => c.body?.title);

  it("counts for the tasks that are still to come", async () => {
    const [, b, c] = [task("One"), task("Two"), task("Three"), task("Four")];
    await when("One", () => {
      deleteTask(db, b.id);
      updateTask(db, c.id, { title: "Three, changed" });
    }).sync(tableId);
    expect(sent()).toEqual(["One", "Three, changed", "Four"]);
  });

  it("ends it when you turn it off", async () => {
    for (const t of ["One", "Two", "Three"]) task(t);
    openIssues = [{ number: 9, html_url: "https://github.com/o/r/issues/9", title: "From the phone", body: "", labels: [], author_association: "OWNER" }];
    await when("One", () => void updateTable(db, tableId, { issuesSync: false })).sync(tableId);
    expect(sent()).toEqual(["One"]);
    expect(listTasks(db, tableId)).toHaveLength(3);
  });
});

describe("an issue two Roundtables can see", () => {
  it("is marked when it is taken, and one that is marked is left alone", async () => {
    openIssues = [issue(5, "Mine", ["seat:claude"]), issue(6, "Theirs", ["seat:claude", "Roundtable:taken"])];
    await sync.sync(tableId);
    expect(listTasks(db, tableId).map((t) => t.title)).toEqual(["Mine"]);
    expect(calls.filter((c) => c.args.some((a) => a.includes("/issues/"))).map((c) => [c.args[3], c.body])).toEqual([["repos/o/r/issues/5/labels", { labels: ["roundtable:taken"] }]]);
  });

  it("becomes a task at one table when two copies of the project are connected", async () => {
    const copy = createTable(db, { root: "C:/Code/Copy", githubRepo: "o/r", baseBranch: "main" }, "Copy").table.id;
    updateTable(db, copy, { issuesSync: true });
    openIssues = [issue(5, "Dark mode", ["seat:claude"])];
    await sync.syncAll();
    expect([listTasks(db, tableId).length, listTasks(db, copy).length]).toEqual([1, 0]);
  });
});

describe("an issue GitHub marked although its answer never came", () => {
  const labeled = { number: 9, html_url: "https://github.com/o/r/issues/9", title: "From my phone", body: "", labels: [{ name: "roundtable" }], author_association: "OWNER" };

  it("still becomes a task, also after a restart, and one that another Roundtable marked doesn't", async () => {
    openIssues = [labeled];
    refuse = [[/issues\/9\/labels/, "Post https://api.github.com: read: connection timed out"]];
    await sync.sync(tableId);
    expect(getTable(db, tableId)?.issuesError).toContain("timed out");
    expect(listTasks(db, tableId)).toEqual([]);

    const taken = { ...labeled, labels: [{ name: "roundtable" }, { name: "roundtable:taken" }] };
    openIssues = [taken, { ...taken, number: 10, html_url: "https://github.com/o/r/issues/10", title: "Theirs" }];
    refuse = [];
    const again = new IssueSync(db, bus, { gh: fakeGh, dataDir: dir, intervalMs: 0, log: () => undefined });
    await again.sync(tableId);
    await again.sync(tableId);
    expect(listTasks(db, tableId).map((t) => t.title)).toEqual(["From my phone"]);
  });
});

describe("an issue that is there already", () => {
  const made = () => calls.filter((c) => c.args.includes("POST") && c.args.includes("repos/o/r/issues"));

  it("is linked when GitHub made it but its answer never came", async () => {
    const t = task();
    refuse = [[/POST repos\/o\/r\/issues /, "timeout"]];
    await sync.sync(tableId);
    expect(getTask(db, t.id)?.issueUrl).toBeNull();
    openIssues = [{ ...issue(40, "Fix the header"), body: String(made()[0]?.body?.body) }];
    refuse = [];
    calls = [];
    await sync.sync(tableId);
    expect(made()).toHaveLength(0);
    expect(getTask(db, t.id)?.issueUrl).toBe("https://github.com/o/r/issues/40");
    // The same task number on another computer is another task.
    db.prepare("DELETE FROM issue_links").run();
    db.prepare("UPDATE tasks SET issue_url = NULL, created_at = '2099-01-01T00:00:00.000Z'").run();
    await sync.sync(tableId);
    expect(made()).toHaveLength(1);
    expect(listTasks(db, tableId)).toHaveLength(1);
  });

  it("opens none when GitHub's list can't be read", async () => {
    task();
    refuse = [[/GET repos\/o\/r\/issues\?/, "HTTP 502"]];
    await sync.sync(tableId);
    expect(made()).toHaveLength(0);
    expect(getTable(db, tableId)?.issuesError).toContain("HTTP 502");
  });
});

describe("the list of labeled issues", () => {
  it("is read to its end", async () => {
    openIssues = [...Array.from({ length: 120 }, (_, i) => ({ ...issue(200 - i, "A pull request"), pull_request: {} })), issue(5, "An old one")];
    await sync.sync(tableId);
    expect(listTasks(db, tableId).map((t) => t.title)).toEqual(["An old one"]);
  });

  it("is a problem when it isn't a list", async () => {
    const cut: GhRunner = async (args, cwd) => ((args[1] ?? "").includes("issues?") ? { code: 0, stdout: '[{"number": 5, "title": "Cut o', stderr: "", timedOut: false } : ((await fakeGh?.(args, cwd)) as RunResult));
    const cutSync = new IssueSync(db, bus, { gh: cut, dataDir: dir, intervalMs: 0, log: () => undefined });
    await cutSync.sync(tableId);
    expect(getTable(db, tableId)?.issuesError).toBe("GitHub's list of issues couldn't be read");
  });

  it("takes in an issue that quotes Roundtable's line, and none that a Roundtable opened", async () => {
    const other = createTask(db, { tableId, title: "Elsewhere", details: "", seat: null, acceptance: [], dependsOn: [] });
    const ours = issueBody(other);
    deleteTask(db, other.id);
    const older = ours.split("\n").slice(0, -1).join("\n");
    openIssues = [issue(5, "Quotes it", [], `The page says "${MADE_BY}" twice.\n\n> ${MADE_BY}.`), issue(6, "Ours", [], `${ours}\n\nMore words.`), issue(7, "Ours, older", [], older)];
    expect(older).toContain(MADE_BY);
    await sync.sync(tableId);
    expect(listTasks(db, tableId).map((t) => t.title)).toEqual(["Quotes it"]);
  });

  it("counts the ones from people outside the project", async () => {
    openIssues = [{ ...issue(5, "Stranger"), author_association: "NONE" }, issue(6, "Mine")];
    await sync.sync(tableId);
    expect(listTasks(db, tableId).map((t) => t.title)).toEqual(["Mine"]);
    expect(getTable(db, tableId)?.issuesSkipped).toBe(1);
    openIssues = [];
    await sync.sync(tableId);
    expect(getTable(db, tableId)?.issuesSkipped).toBe(0);
  });
});

describe("Sync now", () => {
  it("reads GitHub also when another pass is going, and answers once it has", async () => {
    let let_go = () => {};
    const slow: GhRunner = async (args, cwd) => {
      if (args[1]?.includes("/labels?")) await new Promise<void>((r) => (let_go = r));
      return (await fakeGh?.(args, cwd)) as RunResult;
    };
    const s = new IssueSync(db, bus, { gh: slow, dataDir: dir, intervalMs: 0, log: () => undefined });
    const first = s.sync(tableId, { importIssues: false });
    openIssues = [issue(5, "Just made")];
    const now = Promise.all([s.sync(tableId, { importIssues: false }), s.sync(tableId), s.sync(tableId, { importIssues: false })]);
    let_go();
    await first;
    expect(listTasks(db, tableId)).toHaveLength(0);
    await now;
    expect(listTasks(db, tableId).map((t) => t.title)).toEqual(["Just made"]);
  });
});

describe("an issue's text", () => {
  it("comes in as long as a task can hold, and says when there is more", async () => {
    const long = "word ".repeat(3000).trim();
    openIssues = [issue(5, "Long", [], `${long} LAST`), issue(6, "Too long", [], "word ".repeat(9000))];
    await sync.sync(tableId);
    const [a, b] = listTasks(db, tableId);
    expect(a?.details).toBe(`${long} LAST\n\nFrom GitHub issue #5.`);
    expect(b?.details).toContain("[The issue goes on.");
    expect(b?.details).toMatch(/From GitHub issue #6\.$/);
    // Editing the task has to work: that takes 20,000 characters.
    expect(b?.details.length).toBeLessThanOrEqual(20_000);
  });

  it("goes out whole", () => {
    const t = createTask(db, { tableId, title: "Long", details: `${"word ".repeat(3900)}LAST`, seat: null, acceptance: [], dependsOn: [] });
    expect(issueBody(t)).toContain("LAST");
  });
});

describe("a seat label added later", () => {
  it("starts a task that waits without an AI, once", async () => {
    openIssues = [issue(5, "Dark mode")];
    await sync.sync(tableId);
    const id = listTasks(db, tableId)[0]!.id;
    expect(getTask(db, id)).toMatchObject({ seat: null, queued: false });
    openIssues = [issue(5, "Dark mode, now with other words", ["seat:codex"])];
    await sync.sync(tableId);
    expect(getTask(db, id)).toMatchObject({ seat: "codex", queued: true, title: "Dark mode" });
    // You took the AI off again: the old label doesn't put it back.
    updateTask(db, id, { seat: null, queued: false });
    await sync.sync(tableId);
    expect(getTask(db, id)).toMatchObject({ seat: null, queued: false });
  });

  it("changes nothing on a task that has an AI, was started, or whose seat is off", async () => {
    updateTable(db, tableId, { seats: [{ seat: "agy", role: "Pages", enabled: false }] });
    openIssues = [issue(5, "Has one", ["seat:claude"]), issue(6, "Started"), issue(7, "Off")];
    await sync.sync(tableId);
    const ids = listTasks(db, tableId).map((t) => t.id);
    db.prepare("UPDATE tasks SET state = 'failed' WHERE id = ?").run(ids[1]);
    openIssues = [issue(5, "Has one", ["seat:codex"]), issue(6, "Started", ["seat:codex"]), issue(7, "Off", ["seat:agy"])];
    await sync.sync(tableId);
    expect(ids.map((id) => getTask(db, id)).map((t) => [t?.seat, t?.queued])).toEqual([["claude", true], [null, false], [null, false]]);
  });
});
