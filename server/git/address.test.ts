import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ConnectResponse, TableInfo } from "../../shared/types.js";
import { createApp } from "../app.js";
import { getTable, updateTable } from "../db/tables.js";
import { TOKEN_HEADER, allowedHosts } from "../security.js";
import { git, world } from "../world.kit.js";

vi.setConfig({ testTimeout: 60_000 });

let w: ReturnType<typeof world> | null = null;
afterEach(() => (w?.close(), (w = null)));

/** The folder's origin reads as a GitHub address, while git really talks to the local one. */
function putOnGitHub(world_: NonNullable<typeof w>, name = "me/demo"): void {
  const url = `https://github.com/${name}.git`;
  git(world_.repo, "remote", "set-url", "origin", url);
  // pushInsteadOf and a push address change where git goes, not what "get-url" says.
  git(world_.repo, "remote", "set-url", "--push", "origin", world_.origin);
}
async function connect(world_: NonNullable<typeof w>): Promise<TableInfo> {
  const app = createApp({ token: "t", hosts: allowedHosts(4545), version: "test", db: world_.db });
  const r = await app.request("/api/tables", { method: "POST", headers: { host: "127.0.0.1:4545", [TOKEN_HEADER]: "t", "content-type": "application/json" }, body: JSON.stringify({ path: world_.repo }) });
  return ((await r.json()) as ConnectResponse as { table: TableInfo }).table;
}

describe("a project whose place on GitHub changes", () => {
  it("is known as soon as the folder is connected again, and old tasks get no issues for it", async () => {
    w = world({ github: null });
    const t = w.task("Before GitHub");
    expect(getTable(w.db, w.tableId)?.githubRepo).toBe(null);
    putOnGitHub(w);
    expect(await connect(w)).toMatchObject({ id: w.tableId, githubRepo: "me/demo" });
    const since = (w.db.prepare("SELECT issues_since FROM tables WHERE id = ?").get(w.tableId) as { issues_since: string }).issues_since;
    expect(since >= t.createdAt).toBe(true);
    // Without a remote the saved address stays.
    git(w.repo, "remote", "remove", "origin");
    expect(await connect(w)).toMatchObject({ githubRepo: "me/demo" });
  });

  it("is noticed when a task starts", async () => {
    w = world({ github: null });
    putOnGitHub(w, "me/new-name");
    const t = w.task("Footer");
    await w.run(t.id, "");
    expect(getTable(w.db, w.tableId)?.githubRepo).toBe("me/new-name");
  });
});

describe("a base branch renamed on GitHub", () => {
  it("is followed by the next task and by connecting again", async () => {
    w = world();
    git(w.origin, "branch", "-m", "main", "trunk");
    const t = w.task("Footer");
    const done = await w.run(t.id, `put("a.js", "1");`);
    expect(done.state).toBe("review");
    expect(w.prs[0]?.base).toBe("trunk");
    expect(getTable(w.db, w.tableId)?.baseBranch).toBe("trunk");
    expect(w.log(t.id)).toMatch(/no branch called main anymore, so this table uses its default branch now: trunk/);
    git(w.origin, "branch", "-m", "trunk", "stable");
    expect((await connect(w)).baseBranch).toBe("stable");
  });

  it("stays as you set it in Table settings, and the task says why it can't start", async () => {
    w = world();
    updateTable(w.db, w.tableId, { baseBranch: "main" });
    git(w.origin, "branch", "-m", "main", "trunk");
    const t = w.task("Footer");
    expect((await w.run(t.id, "")).state).toBe("failed");
    expect(w.log(t.id)).toMatch(/GitHub has no branch called "main" anymore \(its default is "trunk"\)\. Pick the base branch in Table settings/);
    expect(path.basename((await connect(w)).path)).toBe("Demo Site");
    expect(getTable(w.db, w.tableId)?.baseBranch).toBe("main");
  });
});
