// The notes feed, notes the user writes, and "Write AGENTS.md" (A9).
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AgentsResponse, CheckItem, NoteInfo, NotesResponse, ServerEvent } from "../../shared/types.js";
import { createApp } from "../app.js";
import { openDb } from "../db/index.js";
import { addNote, latestNotes } from "../db/runs.js";
import { createTable } from "../db/tables.js";
import { EventBus } from "../events.js";
import { agentsSection, mergeAgents } from "../git/agents-md.js";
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

const root = mkdtempSync(path.join(tmpdir(), "rt notes "));
const folder = path.join(root, "My Site");
let tableId = 0;
beforeAll(() => {
  tableId = createTable(db, { root: folder, githubRepo: null, baseBranch: "main" }, "My Site").table.id;
});
afterAll(() => {
  db.close();
  rmSync(root, { recursive: true, force: true });
});

describe("notes the user writes", () => {
  it("saves a note with secrets hidden, tells the page, and puts it in the feed", async () => {
    const seen: ServerEvent[] = [];
    const off = bus.subscribe((e) => seen.push(e));
    const { status, json } = await call<NoteInfo>("POST", "/notes", { tableId, text: "  Use the new logo.\nAPI_KEY=abcdef123456  " });
    off();
    expect(status).toBe(201);
    expect(json).toMatchObject({ tableId, seat: null, taskId: null, text: "Use the new logo.\nAPI_KEY=[hidden]" });
    expect(seen).toContainEqual({ type: "notes", tableId });
    const feed = await call<NotesResponse>("GET", `/notes?tableId=${tableId}`);
    expect(feed.json.notes[0]?.id).toBe(json.id);
    expect(latestNotes(db, tableId).at(-1)?.text).not.toContain("abcdef123456");
  });

  it("gives every note when asked, and always says how many there are", async () => {
    const id = createTable(db, { root: path.join(root, "Busy"), githubRepo: null, baseBranch: "main" }, "Busy").table.id;
    for (let i = 1; i <= 61; i++) addNote(db, { tableId: id, taskId: null, seat: "claude", text: `Note ${i}` });
    const latest = (await call<NotesResponse>("GET", `/notes?tableId=${id}`)).json;
    expect([latest.notes.length, latest.total]).toEqual([50, 61]);
    const all = (await call<NotesResponse>("GET", `/notes?tableId=${id}&all=1`)).json;
    expect([all.notes.length, all.total, all.notes.at(-1)?.text]).toEqual([61, 61, "Note 1"]);
  });

  it("refuses an empty or long note, and an unknown table", async () => {
    expect((await call("POST", "/notes", { tableId, text: "   " })).status).toBe(400);
    expect((await call("POST", "/notes", { tableId })).status).toBe(400);
    expect((await call("POST", "/notes", { tableId, text: "x".repeat(2001) })).status).toBe(400);
    expect((await call("POST", "/notes", { tableId: 999, text: "hi" })).status).toBe(404);
  });

  it("stays in every prompt and in the feed however many notes the seats add", async () => {
    const mine = createTable(db, { root: path.join(root, "Busy"), githubRepo: null, baseBranch: "main" }, "Busy").table.id;
    const { json } = await call<NoteInfo>("POST", "/notes", { tableId: mine, text: "Never change anything in legacy/." });
    for (let i = 1; i <= 60; i++) addNote(db, { tableId: mine, taskId: null, seat: "claude", text: `run ${i}` });
    const told = latestNotes(db, mine).map((n) => n.text);
    expect(told).toEqual(["Never change anything in legacy/.", ...Array.from({ length: 10 }, (_, i) => `run ${51 + i}`)]);
    const feed = (await call<NotesResponse>("GET", `/notes?tableId=${mine}`)).json.notes;
    expect(feed[0]?.text).toBe("run 60");
    expect(feed.at(-1)?.id).toBe(json.id);
  });

  it("says when your notes are full, instead of leaving some out", async () => {
    const full = createTable(db, { root: path.join(root, "Full"), githubRepo: null, baseBranch: "main" }, "Full").table.id;
    for (let i = 0; i < 10; i++) expect((await call("POST", "/notes", { tableId: full, text: "x".repeat(2000) })).status).toBe(201);
    const refused = await call<{ error: string }>("POST", "/notes", { tableId: full, text: "one more" });
    expect(refused.status).toBe(400);
    expect(refused.json.error).toMatch(/Remove one you no longer need/);
    expect(latestNotes(db, full)).toHaveLength(10);
  });

  it("removes a note", async () => {
    const { json } = await call<NoteInfo>("POST", "/notes", { tableId, text: "Wrong note" });
    expect((await call("DELETE", `/notes/${json.id}`)).status).toBe(200);
    expect((await call("DELETE", `/notes/${json.id}`)).status).toBe(404);
    const feed = await call<NotesResponse>("GET", `/notes?tableId=${tableId}`);
    expect(feed.json.notes.some((n) => n.id === json.id)).toBe(false);
  });
});

describe("AGENTS.md", () => {
  const table = {
    chairSeat: "claude" as const,
    seats: [
      { seat: "claude" as const, role: "Website code", enabled: true, model: "auto", effort: "auto" },
      { seat: "agy" as const, role: "", enabled: true, model: "auto", effort: "auto" },
      { seat: "codex" as const, role: "Odd jobs", enabled: false, model: "auto", effort: "auto" },
    ],
  };

  it("lists the seats that are on, with their roles", () => {
    const section = agentsSection(table);
    expect(section).toContain("- **Claude Code** (Chair: plans and checks the work): Website code");
    expect(section).toContain("- **Antigravity CLI**: Videos");
    expect(section).not.toContain("Codex");
  });

  it("makes a new file, or swaps only its own part and keeps the rest and the line endings", () => {
    const section = agentsSection(table);
    expect(mergeAgents(null, section)).toBe(`# Agents\n\n${section}\n`);
    const appended = mergeAgents("# Rules\r\nBe kind.\r\n", section);
    expect(appended.startsWith("# Rules\r\nBe kind.\r\n\r\n<!-- roundtable:start -->")).toBe(true);
    expect(appended).not.toMatch(/[^\r]\n/);
    const old = "# Rules\n\n<!-- roundtable:start -->\nold roles\n<!-- roundtable:end -->\n\nMore rules.\n";
    const swapped = mergeAgents(old, section);
    expect(swapped).toBe(`# Rules\n\n${section}\n\nMore rules.\n`);
    expect(mergeAgents(swapped, section)).toBe(swapped);
  });

  it("changes nothing when the end of its own part is gone, and says how to put that right", () => {
    const section = agentsSection(table);
    const open = "<!-- roundtable:start -->\nold roles\n\nMy rules.\n";
    for (const text of [open, `${open}\n${section}\n`]) expect(() => mergeAgents(text, section)).toThrow(/Put that line back below Roundtable's part/);
  });

  it("writes it into the table's folder on request, and says when nothing changed", async () => {
    const missing = await call<{ error: string }>("POST", `/tables/${tableId}/agents-md`);
    expect(missing.status).toBe(400);

    mkdirSync(folder, { recursive: true });
    const first = await call<AgentsResponse>("POST", `/tables/${tableId}/agents-md`);
    expect(first.status).toBe(200);
    expect(first.json).toEqual({ path: path.join(folder, "AGENTS.md"), created: true, changed: true });
    expect(readFileSync(path.join(folder, "AGENTS.md"), "utf8")).toContain("- **Claude Code** (Chair");
    const again = await call<AgentsResponse>("POST", `/tables/${tableId}/agents-md`);
    expect(again.json).toMatchObject({ created: false, changed: false });

    writeFileSync(path.join(folder, "AGENTS.md"), "# Mine\n");
    await call<AgentsResponse>("POST", `/tables/${tableId}/agents-md`);
    expect(readFileSync(path.join(folder, "AGENTS.md"), "utf8").startsWith("# Mine\n\n<!-- roundtable:start -->")).toBe(true);
    expect(existsSync(path.join(folder, ".git"))).toBe(false);
    expect((await call("POST", "/tables/999/agents-md")).status).toBe(404);
  });

  it("leaves an AGENTS.md in another encoding as it is, and says so", async () => {
    const file = path.join(folder, "AGENTS.md");
    const text = "# Our rules\r\nÜber alles: café first.\r\n";
    for (const bytes of [Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, "utf16le")]), Buffer.from("# Rules\n", "utf16le"), Buffer.from(text, "latin1")]) {
      writeFileSync(file, bytes);
      const r = await call<{ error: string }>("POST", `/tables/${tableId}/agents-md`);
      expect(r.status).toBe(400);
      expect(r.json.error).toMatch(/isn't saved as UTF-8/);
      expect(readFileSync(file).equals(bytes)).toBe(true);
    }
    // UTF-8 with a mark at the start keeps it.
    writeFileSync(file, `\uFEFF${text}`);
    expect((await call("POST", `/tables/${tableId}/agents-md`)).status).toBe(200);
    expect(readFileSync(file, "utf8").startsWith(`\uFEFF${text}`)).toBe(true);
  });
});
