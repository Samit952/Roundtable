import { existsSync, mkdirSync, renameSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TableInfo } from "../../shared/types.js";
import { createApp } from "../app.js";
import { createTable, listTables } from "../db/tables.js";
import { addNote } from "../db/runs.js";
import { TOKEN_HEADER, allowedHosts } from "../security.js";
import { git, makeRepo, world } from "../world.kit.js";

vi.setConfig({ testTimeout: 60_000 });

type World = ReturnType<typeof world>;
let w: World | null = null;
afterEach(() => (w?.close(), (w = null)));

async function call(world_: World, method: string, url: string, body?: unknown) {
  const app = createApp({ token: "t", hosts: allowedHosts(4545), version: "test", db: world_.db });
  const r = await app.request(`/api${url}`, { method, headers: { host: "127.0.0.1:4545", [TOKEN_HEADER]: "t", "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: r.status, json: (await r.json()) as TableInfo & { error?: string; table?: TableInfo } };
}

/** A project with one task whose first round is done, its folder renamed afterwards. */
async function moved(): Promise<{ w: World; to: string; taskId: number }> {
  const at = (w = world());
  const t = at.task("Footer");
  await at.run(t.id, `put("a.js", "1");`);
  const to = path.join(at.root, "New place", "Renamed Site");
  mkdirSync(path.dirname(to));
  renameSync(at.repo, to);
  return { w: at, to, taskId: t.id };
}

describe("a project folder that was moved", () => {
  it("is told, and after you say where it is, its tasks go on in their own folders", async () => {
    const m = await moved();
    expect((await call(m.w, "GET", `/tables/${m.w.tableId}`)).json.folderGone).toBe(true);
    const r = await call(m.w, "POST", `/tables/${m.w.tableId}/folder`, { path: m.to });
    expect([r.status, r.json]).toMatchObject([200, { id: m.w.tableId, path: m.to, name: "Renamed Site" }]);
    expect(r.json.folderGone).toBeUndefined();
    const folder = m.w.folder(m.taskId);
    expect(git(folder, "log", "--format=%s", "-1")).toContain("Footer");
    const again = await m.w.run(m.taskId, `put("b.js", "2");`);
    expect(again.state).toBe("review");
    expect(m.w.folder(m.taskId)).toBe(folder);
    expect(m.w.published(again.branch ?? "")).toEqual(expect.arrayContaining(["a.js", "b.js"]));
  });

  it("is recognised when you connect it at its new place", async () => {
    const m = await moved();
    const r = await call(m.w, "POST", "/tables", { path: m.to });
    expect(r.json.table).toMatchObject({ id: m.w.tableId, path: m.to });
    expect(listTables(m.w.db)).toHaveLength(1);
  });

  it("takes the place of an empty table made there, but not of one in use", async () => {
    const m = await moved();
    const second = createTable(m.w.db, { root: m.to, githubRepo: "me/demo", baseBranch: "main" }, "Renamed Site").table;
    const note = addNote(m.w.db, { tableId: second.id, taskId: null, seat: null, text: "Mine" });
    const refused = await call(m.w, "POST", `/tables/${m.w.tableId}/folder`, { path: m.to });
    expect([refused.status, refused.json.error]).toEqual([400, expect.stringContaining("already connected")]);
    m.w.db.prepare("DELETE FROM notes WHERE id = ?").run(note.id);
    expect((await call(m.w, "POST", `/tables/${m.w.tableId}/folder`, { path: m.to })).status).toBe(200);
    expect(listTables(m.w.db).map((t) => t.id)).toEqual([m.w.tableId]);
  });

  it("isn't mixed up with another project, a fresh clone, or a folder that is still there", async () => {
    const m = await moved();
    const clone = path.join(m.w.root, "clone");
    git(m.w.root, "clone", "-q", m.w.origin, clone);
    git(clone, "checkout", "-q", "--detach");
    const root = path.join(m.w.root, "else");
    mkdirSync(root);
    const { repo: other } = makeRepo(root, { "x.txt": "x" });
    for (const folder of [clone, other]) {
      const r = await call(m.w, "POST", `/tables/${m.w.tableId}/folder`, { path: folder });
      expect([r.status, r.json.error]).toEqual([400, expect.stringContaining("doesn't have the branches")]);
      expect((await call(m.w, "POST", "/tables", { path: folder })).json.table?.id).not.toBe(m.w.tableId);
    }
    renameSync(m.to, m.w.repo);
    expect(existsSync(m.w.repo)).toBe(true);
    expect((await call(m.w, "POST", `/tables/${m.w.tableId}/folder`, { path: clone })).json.error).toContain("still at");
  });
});
