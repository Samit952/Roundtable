import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { handMoves, type CheckItem, type ServerEvent, type TaskInfo, type TasksResponse } from "../../shared/types.js";
import { createApp } from "../app.js";
import { openDb } from "../db/index.js";
import { createTable } from "../db/tables.js";
import { updateTask } from "../db/tasks.js";
import { EventBus } from "../events.js";
import { TOKEN_HEADER, allowedHosts, generateToken } from "../security.js";

const token = generateToken();
const fakeCheck: CheckItem = { id: "git", label: "Git", optional: false, status: "ok", detail: "Found" };
const db = openDb(":memory:");
const bus = new EventBus();
const app = createApp({
  token,
  hosts: allowedHosts(4545),
  version: "0.0.0-test",
  db,
  bus,
  deps: { detectAll: async () => [fakeCheck], detectOne: async () => fakeCheck, pickFolder: async () => null },
});
const headers = { host: "127.0.0.1:4545", [TOKEN_HEADER]: token, "content-type": "application/json" };

async function call<T>(method: string, url: string, body?: unknown): Promise<{ status: number; json: T }> {
  const res = await app.request(`/api${url}`, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: res.status, json: (await res.json()) as T };
}

let tableId = 0;
let otherTableId = 0;
beforeAll(() => {
  const repo = (root: string) => ({ root, githubRepo: null, baseBranch: "main" });
  tableId = createTable(db, repo("C:\\Code\\Site One"), "Site One").table.id;
  otherTableId = createTable(db, repo("C:\\Code\\Site Two"), "Site Two").table.id;
});
afterAll(() => db.close());

async function newTask(body: Record<string, unknown>): Promise<TaskInfo> {
  const { status, json } = await call<TaskInfo>("POST", "/tasks", { tableId, seat: null, ...body });
  expect(status).toBe(201);
  return json;
}

describe("tasks API", () => {
  it("creates, lists, edits and deletes a task", async () => {
    const t = await newTask({ title: "  Add a footer link  ", seat: "claude", acceptance: ["Link works", "  ", "Opens in a new tab"] });
    expect(t).toMatchObject({ title: "Add a footer link", seat: "claude", state: "todo", acceptance: ["Link works", "Opens in a new tab"], dependsOn: [] });

    const list = await call<TasksResponse>("GET", `/tasks?tableId=${tableId}`);
    expect(list.json.tasks.map((x) => x.id)).toContain(t.id);

    const edited = await call<TaskInfo>("PATCH", `/tasks/${t.id}`, { title: "Add an Instagram link", details: "In the footer", seat: null });
    expect(edited.status).toBe(200);
    expect(edited.json).toMatchObject({ title: "Add an Instagram link", details: "In the footer", seat: null });
    expect(edited.json.updatedAt >= t.updatedAt).toBe(true);

    expect((await call("DELETE", `/tasks/${t.id}`)).status).toBe(200);
    expect((await call("GET", `/tasks/${t.id}`)).status).toBe(404);
  });

  it("keeps the reason for its AI only while it has that AI", async () => {
    const t = await newTask({ title: "Fix the menu", seat: "codex" });
    db.prepare("UPDATE tasks SET why_this_seat = 'Codex is best at small fixes' WHERE id = ?").run(t.id);
    const same = await call<TaskInfo>("PATCH", `/tasks/${t.id}`, { title: "Fix the top menu", seat: "codex" });
    expect(same.json.whyThisSeat).toBe("Codex is best at small fixes");
    expect((await call<TaskInfo>("PATCH", `/tasks/${t.id}`, { seat: "claude" })).json).toMatchObject({ seat: "claude", whyThisSeat: null });
  });

  it("marks one-line tasks for the Chair and clears the mark on edit", async () => {
    expect((await newTask({ title: "Plain" })).chairFills).toBe(false);
    const quick = await newTask({ title: "Fix the footer", chairFills: true });
    expect(quick.chairFills).toBe(true);
    const edited = await call<TaskInfo>("PATCH", `/tasks/${quick.id}`, { acceptance: ["Footer has the link"], chairFills: false });
    expect(edited.json.chairFills).toBe(false);
  });

  it("rejects a blank title, a missing table and a seat that is off", async () => {
    expect((await call("POST", "/tasks", { tableId, title: "   ", seat: null })).status).toBe(400);
    expect((await call("POST", "/tasks", { tableId: 9999, title: "x", seat: null })).status).toBe(404);
    await call("PATCH", `/tables/${tableId}`, { seats: [{ seat: "codex", role: "Odd jobs", enabled: false }] });
    const off = await call<{ error: string }>("POST", "/tasks", { tableId, title: "x", seat: "codex" });
    expect(off.status).toBe(400);
    expect(off.json.error).toMatch(/turned off/);
  });

  it("moves only along the A7 transitions", async () => {
    const t = await newTask({ title: "Move me" });
    // Only the runner sets Working (POST /tasks/:id/start), never a hand move, seat or not.
    expect((await call("PATCH", `/tasks/${t.id}`, { state: "working" })).status).toBe(400);
    const byHand = await call<{ error: string }>("PATCH", `/tasks/${t.id}`, { state: "working", seat: "agy" });
    expect(byHand.status).toBe(400);
    expect(byHand.json.error).toMatch(/Use Start/);
    // A start does this when the AI is out of usage. By hand, nothing would start the task again.
    expect(handMoves("todo")).toEqual([]);
    const parked = await call<{ error: string }>("PATCH", `/tasks/${t.id}`, { state: "waiting_for_limit" });
    expect(parked.status).toBe(400);
    expect(parked.json.error).toMatch(/Use Start/);
    updateTask(db, t.id, { state: "working" }); // as the runner would
    // Working can't jump straight to Done.
    const bad = await call<{ error: string }>("PATCH", `/tasks/${t.id}`, { state: "done" });
    expect(bad.status).toBe(400);
    expect(bad.json.error).toBe("A task can't go from Working to Done");
    expect((await call<TaskInfo>("PATCH", `/tasks/${t.id}`, { state: "checking" })).json.state).toBe("checking");
    // Review comes with a push and a pull request: from a pass or from Approve, never by hand.
    for (const s of ["checking", "needs_you"] as const) {
      updateTask(db, t.id, { state: s });
      const toReview = await call<{ error: string }>("PATCH", `/tasks/${t.id}`, { state: "review" });
      expect(toReview.status).toBe(400);
      expect(toReview.json.error).toMatch(/Use Approve/);
      expect(handMoves(s)).not.toContain("review");
    }
    updateTask(db, t.id, { state: "review" });
    expect((await call<TaskInfo>("PATCH", `/tasks/${t.id}`, { state: "done" })).json.state).toBe("done");
    // Done is the end of the line.
    expect((await call("PATCH", `/tasks/${t.id}`, { state: "todo" })).status).toBe(400);
  });

  it("keeps dependencies inside one table and free of loops", async () => {
    const a = await newTask({ title: "A" });
    const b = await newTask({ title: "B", dependsOn: [a.id] });
    const c = await newTask({ title: "C", dependsOn: [b.id] });
    expect(b.dependsOn).toEqual([a.id]);

    expect((await call("PATCH", `/tasks/${a.id}`, { dependsOn: [a.id] })).status).toBe(400);
    const loop = await call<{ error: string }>("PATCH", `/tasks/${a.id}`, { dependsOn: [c.id] });
    expect(loop.status).toBe(400);
    expect(loop.json.error).toMatch(/loop/);

    const elsewhere = await call<TaskInfo>("POST", "/tasks", { tableId: otherTableId, title: "Other", seat: null });
    expect((await call("PATCH", `/tasks/${c.id}`, { dependsOn: [elsewhere.json.id] })).status).toBe(400);

    // Deleting B drops the edges to it, so C no longer waits for anything.
    await call("DELETE", `/tasks/${b.id}`);
    expect((await call<TaskInfo>("GET", `/tasks/${c.id}`)).json.dependsOn).toEqual([]);
  });

  it("announces every change on the bus", async () => {
    const seen: ServerEvent[] = [];
    const off = bus.subscribe((e) => seen.push(e));
    const t = await newTask({ title: "Watched" });
    await call("PATCH", `/tasks/${t.id}`, { title: "Watched twice" });
    await call("DELETE", `/tasks/${t.id}`);
    await call("PATCH", `/tables/${tableId}`, { seats: [{ seat: "codex", role: "Odd jobs", enabled: true }] });
    off();
    expect(seen).toEqual([
      { type: "tasks", tableId },
      { type: "tasks", tableId },
      { type: "tasks", tableId },
      { type: "table", tableId },
    ]);
  });

  it("streams changes to an open /events connection and cleans up when it closes", async () => {
    const before = bus.listenerCount();
    const controller = new AbortController();
    const res = await app.request(`/api/events?tableId=${tableId}`, { headers, signal: controller.signal });
    expect(res.headers.get("content-type")).toMatch(/text\/event-stream/);
    const reader = (res.body as ReadableStream<Uint8Array>).getReader();
    const decoder = new TextDecoder();
    let text = "";
    const readUntil = async (needle: string) => {
      while (!text.includes(needle)) {
        const { value, done } = await reader.read();
        if (done) throw new Error(`stream ended before "${needle}"`);
        text += decoder.decode(value);
      }
    };

    await readUntil("event: ready");
    // A change at another table is filtered out; ours comes through.
    await call("POST", "/tasks", { tableId: otherTableId, title: "Not for us", seat: null });
    await newTask({ title: "For us" });
    await readUntil("event: change");
    expect(text).toContain(`data: {"type":"tasks","tableId":${tableId}}`);
    expect(text).not.toContain(`"tableId":${otherTableId}`);

    await reader.cancel();
    controller.abort();
    await new Promise((r) => setTimeout(r, 20));
    expect(bus.listenerCount()).toBe(before);
  });

  it("keeps three streams open and tells the oldest page to look by itself", async () => {
    const before = bus.listenerCount();
    const open = async () => ((await app.request(`/api/events?tableId=${tableId}`, { headers })).body as ReadableStream<Uint8Array>).getReader();
    const next = async (r: ReadableStreamDefaultReader<Uint8Array>) => {
      const late = new Promise<string>((resolve) => setTimeout(() => resolve("nothing"), 200));
      return Promise.race([late, r.read().then((x) => (x.done ? "ended" : new TextDecoder().decode(x.value).trim()))]);
    };
    const tabs = [await open(), await open(), await open()];
    for (const t of tabs) expect(await next(t)).toContain("event: ready");
    tabs.push(await open());
    // The browser has six connections for all its tabs, so the oldest line goes back to it.
    expect(await next(tabs[0]!)).toContain("event: rest");
    expect(await next(tabs[0]!)).toBe("ended");
    await newTask({ title: "For the others" });
    expect(await next(tabs[1]!)).toContain("event: change");
    expect(bus.listenerCount()).toBe(before + 3);
    for (const t of tabs.slice(1)) await t.cancel();
  });

  it("needs the token for the stream too", async () => {
    const res = await app.request("/api/events", { headers: { host: "127.0.0.1:4545" } });
    expect(res.status).toBe(401);
  });
});
