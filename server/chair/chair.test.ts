// The Chair end to end, over the API: a fake `claude` answers as the Chair
// (no usage spent), real git and a fake Claude Code seat run approved tasks.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ApprovePlanResponse, ChatReply, ChatResponse, PlanInfo, ServerEvent, TaskInfo } from "../../shared/types.js";
import { createApp } from "../app.js";
import { openDb } from "../db/index.js";
import { createPlan, getPlan } from "../db/plans.js";
import { createTable, getTable, updateTable } from "../db/tables.js";
import { createTask, getTask, listTasks } from "../db/tasks.js";
import { EventBus } from "../events.js";
import { RunManager } from "../runs/manager.js";
import { TOKEN_HEADER, allowedHosts, generateToken } from "../security.js";
import { Chair } from "./chair.js";
import { CHAIR_PROMPT } from "./prompts.js";
import { claudeChairCall } from "./runner.js";
import { Dispatcher } from "./dispatcher.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixtures = path.join(here, "..", "seats", "fixtures");

function git(cwd: string, ...args: string[]): string {
  const r = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
}

const root = mkdtempSync(path.join(tmpdir(), "rt chair "));
const repo = path.join(root, "Demo Site");
const dataDir = path.join(root, "data dir");
const db = openDb(":memory:");
const bus = new EventBus();

/** Each scenario gets its own folder of answers for the fake Chair. */
let answersFile = "";
let scenario = 0;
function answers(list: unknown[]): string {
  const dir = path.join(root, `answers ${scenario++}`);
  mkdirSync(dir, { recursive: true });
  answersFile = path.join(dir, "answers.json");
  writeFileSync(answersFile, JSON.stringify(list));
  return dir;
}
function callLog(dir: string, n: number): { args: string[]; input: string; cwd: string } {
  return JSON.parse(readFileSync(path.join(dir, `call-${n}.json`), "utf8")) as { args: string[]; input: string; cwd: string };
}

const runs = new RunManager(db, bus, {
  dataDir,
  findClaude: () => ({ file: process.execPath, prefixArgs: [path.join(fixtures, "fake-claude.mjs"), path.join(fixtures, "claude-add-line.jsonl"), "replay"] }),
  // Never the real programs: a test must not spend anyone's usage.
  findAgy: () => null,
  findCodex: () => null,
  publishDelayMs: 5,
});
const chair = new Chair(db, bus, {
  dataDir,
  call: claudeChairCall(() => ({ file: process.execPath, prefixArgs: [path.join(fixtures, "fake-chair.mjs"), answersFile] })),
  timeoutMs: 10_000,
});
const dispatcher = new Dispatcher(db, runs, bus, 5);

const token = generateToken();
const app = createApp({ token, hosts: allowedHosts(4545), version: "test", db, bus, runs, chair });
const headers = { host: "127.0.0.1:4545", [TOKEN_HEADER]: token, "content-type": "application/json" };
async function call<T>(method: string, url: string, body?: unknown): Promise<{ status: number; json: T }> {
  const res = await app.request(`/api${url}`, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: res.status, json: (await res.json()) as T };
}

let tableId = 0;
beforeAll(() => {
  spawnSync("git", ["init", "-q", "-b", "main", repo]);
  git(repo, "config", "user.name", "Test");
  git(repo, "config", "user.email", "test@example.com");
  git(repo, "config", "core.autocrlf", "false");
  writeFileSync(path.join(repo, "README.md"), "# Demo\n");
  git(repo, "add", ".");
  git(repo, "commit", "-q", "-m", "init");
  tableId = createTable(db, { root: repo, githubRepo: null, baseBranch: "main" }, "Demo Site").table.id;
});

afterAll(() => {
  dispatcher.stop();
  chair.shutdown();
  runs.shutdown();
  db.close();
  rmSync(root, { recursive: true, force: true });
});

async function waitFor(check: () => boolean, ms = 30_000): Promise<void> {
  const until = Date.now() + ms;
  while (!check()) {
    if (Date.now() > until) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 20));
  }
}

/** Waits for every run at the table to end, so tests don't overlap. */
async function settle(): Promise<void> {
  await new Promise((r) => setTimeout(r, 30));
  await waitFor(() => listTasks(db, tableId).every((t) => !runs.isActive(t.id)));
}

const footerPlan = {
  summary: "A footer link for Claude Code and caption ideas for the Gemini app.",
  tasks: [
    {
      key: "t1",
      title: "Add an Instagram link to the footer",
      details: "Add a link to the Instagram profile in the site footer. Open it in a new tab.",
      seat: "claude",
      why_this_seat: "It's a website code change",
      kind: "ui",
      difficulty: "easy",
      acceptance: ["The footer shows an Instagram link", "It opens in a new tab"],
      depends_on: [],
    },
    {
      key: "t2",
      title: "Draft three caption ideas",
      details: "Write three short caption ideas for tonight's reel.",
      seat: "agy",
      why_this_seat: "Writing and ideas",
      acceptance: ["Three captions", "Each under 150 characters"],
      depends_on: [],
    },
  ],
};

async function askGoal(text: string): Promise<PlanInfo> {
  const reply = await call<ChatReply>("POST", "/chat", { tableId, text });
  expect(reply.status).toBe(202);
  const plan = reply.json.plan as PlanInfo;
  expect(plan.status).toBe("planning");
  await chair.whenDone(plan.id);
  return getPlan(db, plan.id) as PlanInfo;
}

describe("the Chair plans a goal", { timeout: 90_000 }, () => {
  it("turns a goal into a plan, using stdin for everything and no tools", async () => {
    const dir = answers([{ result: JSON.stringify(footerPlan) }]);
    const seen: ServerEvent[] = [];
    const off = bus.subscribe((e) => seen.push(e));
    const goal = "Add a footer link to Instagram and draft three caption ideas";
    const plan = await askGoal(goal);
    off();

    expect(plan).toMatchObject({ kind: "goal", status: "ready", goal, seat: "claude", model: "haiku" });
    expect(plan.kind === "goal" && plan.draft?.tasks.map((t) => t.seat)).toEqual(["claude", "agy"]);
    expect(seen).toContainEqual({ type: "chat", tableId });

    // The command line holds only fixed flags; the goal went on stdin.
    const first = callLog(dir, 0);
    expect(first.args).toEqual(["-p", CHAIR_PROMPT, "--model", "haiku", "--output-format", "stream-json", "--verbose", "--tools", "", "--no-session-persistence", "--strict-mcp-config", "--setting-sources", "", "--disable-slash-commands"]);
    expect(first.args.join(" ")).not.toContain("Instagram");
    expect(first.input).toContain(goal);
    // It works in Roundtable's own folder, never the user's repo.
    expect(path.resolve(first.cwd)).toBe(path.resolve(dataDir, "chair", String(tableId)));

    // The thread: the user's goal, then the Chair's summary.
    const chat = await call<ChatResponse>("GET", `/chat?tableId=${tableId}`);
    const last = chat.json.messages.slice(-2);
    expect(last.map((m) => m.role)).toEqual(["user", "chair"]);
    expect(last[1]?.text).toBe(`${footerPlan.summary} 2 tasks, waiting for your approval.`);
    expect(chat.json.plans.find((p) => p.id === plan.id)?.status).toBe("ready");
    // Nothing was made yet.
    expect(listTasks(db, tableId)).toHaveLength(0);
  });

  it("approves once: makes the tasks, then starts the Claude Code task by itself", async () => {
    const plan = (await call<ChatResponse>("GET", `/chat?tableId=${tableId}`)).json.plans.find((p) => p.status === "ready") as PlanInfo;
    const approved = await call<ApprovePlanResponse>("POST", `/plans/${plan.id}/approve`);
    expect(approved.status).toBe(200);
    expect(approved.json.plan.status).toBe("approved");
    const [code, captions] = approved.json.tasks as [TaskInfo, TaskInfo];
    expect(code).toMatchObject({ title: "Add an Instagram link to the footer", seat: "claude", whyThisSeat: "It's a website code change", planId: plan.id, chairFills: false });
    expect(code.acceptance).toEqual(["The footer shows an Instagram link", "It opens in a new tab"]);
    expect(captions).toMatchObject({ seat: "agy", queued: true, state: "todo" });

    // A double click or a second tab can't make them twice.
    expect((await call("POST", `/plans/${plan.id}/approve`)).status).toBe(409);
    expect(listTasks(db, tableId)).toHaveLength(2);

    // The dispatcher starts both: each seat takes its own task. (No real agy here, so that one fails to start.)
    await waitFor(() => getTask(db, code.id)?.state === "needs_you");
    expect(getTask(db, code.id)).toMatchObject({ queued: false, running: false });
    await waitFor(() => getTask(db, captions.id)?.state === "failed");
    expect(getTask(db, captions.id)).toMatchObject({ queued: false });
    const chat = await call<ChatResponse>("GET", `/chat?tableId=${tableId}`);
    expect(chat.json.messages.at(-1)?.text).toMatch(new RegExp(`^Approved\\. Added #${code.id} and #${captions.id}\\.`));
    await settle();
  });

  it("starts a dependent task only once what it waits for is Done", async () => {
    answers([
      {
        result: JSON.stringify({
          summary: "Two steps",
          tasks: [
            { key: "a", title: "First step", details: "", seat: "claude", why_this_seat: "", acceptance: [], depends_on: [], kind: "ui", difficulty: "easy" },
            { key: "b", title: "Second step", details: "", seat: "claude", why_this_seat: "", acceptance: [], depends_on: ["a"], kind: "ui", difficulty: "easy" },
          ],
        }),
      },
    ]);
    const plan = await askGoal("Do it in two steps");
    const { json } = await call<ApprovePlanResponse>("POST", `/plans/${plan.id}/approve`);
    const [a, b] = json.tasks as [TaskInfo, TaskInfo];
    expect(b.dependsOn).toEqual([a.id]);
    await waitFor(() => getTask(db, a.id)?.state === "needs_you");
    await settle();
    expect(getTask(db, b.id)?.state).toBe("todo");

    // The user moves the first one along to Done by hand: the second starts.
    await call("PATCH", `/tasks/${a.id}`, { state: "review" });
    await call("PATCH", `/tasks/${a.id}`, { state: "done" });
    await waitFor(() => getTask(db, b.id)?.state === "needs_you");
    await settle();
  });

  it("approves an edited plan, and refuses one that breaks the rules", async () => {
    answers([{ result: JSON.stringify(footerPlan) }]);
    const plan = await askGoal("Footer link and captions again");
    const bad = { ...footerPlan, tasks: [{ ...footerPlan.tasks[0], depends_on: ["t9"] }] };
    const refused = await call<{ error: string }>("POST", `/plans/${plan.id}/approve`, { draft: bad });
    expect(refused.status).toBe(400);
    expect(refused.json.error).toMatch(/waits for "t9"/);
    expect(getPlan(db, plan.id)?.status).toBe("ready");

    // Drop the code task, rename the other.
    const edited = { summary: footerPlan.summary, tasks: [{ ...footerPlan.tasks[1], title: "Write 3 captions" }] };
    const ok = await call<ApprovePlanResponse>("POST", `/plans/${plan.id}/approve`, { draft: edited });
    expect(ok.status).toBe(200);
    expect(ok.json.tasks.map((t) => t.title)).toEqual(["Write 3 captions"]);
    expect(getPlan(db, plan.id)?.kind === "goal" && getPlan(db, plan.id)?.draft).toMatchObject({ tasks: [{ title: "Write 3 captions" }] });
  });

  it("retries once when the answer doesn't fit, telling the Chair what was wrong", async () => {
    const dir = answers([{ result: "Sure! I'd split it in two." }, { result: "```json\n" + JSON.stringify(footerPlan) + "\n```" }]);
    const plan = await askGoal("Retry me");
    expect(plan.status).toBe("ready");
    expect(callLog(dir, 1).input).toContain("# Your last answer couldn't be used");
    expect(callLog(dir, 1).input).toContain("Sure! I'd split it in two.");
    await call("POST", `/plans/${plan.id}/cancel`);
  });

  it("fails after two answers that don't fit, or when Claude Code reports an error", async () => {
    answers([{ result: "no" }, { result: JSON.stringify({ tasks: [] }) }]);
    const twice = await askGoal("Fail me");
    expect(twice).toMatchObject({ status: "failed", error: expect.stringMatching(/twice.*at least one task/s) });
    const chat = await call<ChatResponse>("GET", `/chat?tableId=${tableId}`);
    expect(chat.json.messages.at(-1)?.text).toMatch(/^I couldn't make a plan\./);

    answers([{ result: "You've hit your limit", is_error: true }]);
    const limit = await askGoal("Out of usage");
    expect(limit).toMatchObject({ status: "failed", error: expect.stringContaining("You've hit your limit") });

    answers([{ exit: 3, stderr: "Not logged in" }]);
    const died = await askGoal("Signed out");
    expect(died.error).toMatch(/exit code 3.*Not logged in/);
  });

  it("cancels while planning, stopping the call", async () => {
    answers([{ hang: true }]);
    const reply = await call<ChatReply>("POST", "/chat", { tableId, text: "Take forever" });
    const plan = reply.json.plan as PlanInfo;
    await new Promise((r) => setTimeout(r, 300));
    const cancelled = await call<PlanInfo>("POST", `/plans/${plan.id}/cancel`);
    expect(cancelled.json.status).toBe("cancelled");
    await chair.whenDone(plan.id);
    expect(getPlan(db, plan.id)?.status).toBe("cancelled");
    expect((await call("POST", `/plans/${plan.id}/approve`)).status).toBe(409);
    expect((await call("POST", `/plans/${plan.id}/cancel`)).status).toBe(409);
  });
});

describe("the chat bar and one-line tasks", { timeout: 90_000 }, () => {
  it("sends @claude straight to the seat as a quick task that starts by itself", async () => {
    const reply = await call<ChatReply>("POST", "/chat", { tableId, text: "@claude add a line to the README" });
    expect(reply.status).toBe(201);
    const task = reply.json.task as TaskInfo;
    expect(task).toMatchObject({ title: "Add a line to the README", seat: "claude", chairFills: false });
    expect(reply.json.plan).toBeUndefined();
    await waitFor(() => getTask(db, task.id)?.state === "needs_you");
    await settle();
    const chat = await call<ChatResponse>("GET", `/chat?tableId=${tableId}`);
    expect(chat.json.messages.at(-1)?.text).toMatch(new RegExp(`^Added #${task.id} for Claude Code\\.`));
  });

  it("explains bad messages and seats that are off", async () => {
    expect((await call<{ error: string }>("POST", "/chat", { tableId, text: "@bard hi" })).json.error).toMatch(/No seat called @bard/);
    await call("PATCH", `/tables/${tableId}`, { seats: [{ seat: "codex", role: "", enabled: false }] });
    expect((await call<{ error: string }>("POST", "/chat", { tableId, text: "@codex hi" })).json.error).toMatch(/Codex CLI is turned off/);
    await call("PATCH", `/tables/${tableId}`, { seats: [{ seat: "codex", role: "", enabled: true }] });
    expect((await call("POST", "/chat", { tableId, text: "  " })).status).toBe(400);
  });

  it("fills in one-line tasks, and approving clears the tag", async () => {
    const one = createTask(db, { tableId, title: "Captions for tonight…", details: "Captions for tonight's reel", seat: null, acceptance: [], dependsOn: [], chairFills: true });
    const dir = answers([
      {
        result: JSON.stringify({
          summary: "Filled in one task.",
          tasks: [{ id: one.id, title: "Write captions for tonight's reel", details: "Three short options.", seat: "agy", why_this_seat: "Writing", acceptance: ["Three options"] }],
        }),
      },
    ]);
    const asked = await call<{ plan: PlanInfo }>("POST", "/plans/fill", { tableId });
    expect(asked.status).toBe(202);
    // It's with the Chair now, so asking again finds nothing waiting.
    expect((await call("POST", "/plans/fill", { tableId, taskIds: [one.id] })).status).toBe(400);
    await chair.whenDone(asked.json.plan.id);
    expect(callLog(dir, 0).input).toContain(`- #${one.id}: Captions for tonight's reel`);
    const plan = getPlan(db, asked.json.plan.id) as PlanInfo;
    expect(plan).toMatchObject({ kind: "fill", status: "ready" });
    expect(getTask(db, one.id)?.chairFills).toBe(true);

    const approved = await call<ApprovePlanResponse>("POST", `/plans/${plan.id}/approve`);
    expect(approved.json.tasks[0]).toMatchObject({ id: one.id, title: "Write captions for tonight's reel", seat: "agy", chairFills: false, acceptance: ["Three options"] });
  });

  it("reads an old Antigravity Chair as Claude Code (the Antigravity CLI takes no request on stdin)", async () => {
    // The API no longer accepts agy as the Chair, and migration 010 moves it; an old row still reads safely.
    db.prepare("UPDATE tables SET chair_seat = 'agy' WHERE id = ?").run(tableId);
    expect(getTable(db, tableId)?.chairSeat).toBe("claude");
    const res = await call<{ error: string }>("PATCH", `/tables/${tableId}`, { chairSeat: "agy" });
    expect(res.status).toBe(400);
    updateTable(db, tableId, { chairSeat: "claude" });
  });

  it("on startup, marks plans cut off mid-planning as failed", () => {
    const plan = createPlan(db, { tableId, kind: "goal", goal: "Cut off", seat: "claude", model: "haiku" });
    expect(chair.recover()).toBe(1);
    expect(getPlan(db, plan.id)?.status).toBe("failed");
    expect(existsSync(dataDir)).toBe(true);
  });
});
