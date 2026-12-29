import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ConnectResponse, TableInfo } from "../../shared/types.js";
import { createApp } from "../app.js";
import { openDb } from "../db/index.js";
import { TOKEN_HEADER, allowedHosts } from "../security.js";
import { git, makeRepo } from "../world.kit.js";
import { baseBranchProblem, inspectFolder } from "./repo.js";
import { prepareWorktree } from "./worktrees.js";

vi.setConfig({ testTimeout: 60_000 });

let root = "";
beforeEach(() => {
  root = mkdtempSync(path.join(os.tmpdir(), "rt base "));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const base = async (folder: string) => {
  const found = await inspectFolder(folder);
  return found.kind === "repo" ? found.info.baseBranch : null;
};

describe("the base branch of a folder", () => {
  it("is what origin says, not the branch that happens to be open", async () => {
    const { repo, origin } = makeRepo(root);
    git(repo, "checkout", "-q", "-b", "feature/login");
    expect(await base(repo)).toBe("main");
    // Renamed on GitHub after the clone, with git's own copy still on the old name.
    git(repo, "remote", "set-head", "origin", "main");
    git(origin, "branch", "-m", "main", "trunk");
    expect(await base(repo)).toBe("trunk");
  });

  it("is main or master before the open branch when origin can't say", async () => {
    const { repo } = makeRepo(root);
    git(repo, "remote", "remove", "origin");
    git(repo, "checkout", "-q", "-b", "feature/login");
    expect(await base(repo)).toBe("main");
    git(repo, "branch", "-m", "main", "master");
    expect(await base(repo)).toBe("master");
    git(repo, "checkout", "-q", "--detach");
    expect(await base(repo)).toBe("master");
    git(repo, "checkout", "-q", "feature/login");
    git(repo, "branch", "-D", "master");
    expect(await base(repo)).toBe("feature/login");
  });

  it("is fetched in a clone that keeps only its own branch", async () => {
    const { repo, origin } = makeRepo(root);
    git(repo, "config", "remote.origin.fetch", "+refs/heads/main:refs/remotes/origin/main");
    git(origin, "branch", "develop", "main");
    expect(await baseBranchProblem(repo, "develop")).toBeNull();
    const wt = await prepareWorktree({ repoPath: repo, baseBranch: "develop", dataDir: path.join(root, "data"), tableId: 1, taskId: 1, title: "Footer" });
    expect(wt.startPoint).toBe("refs/remotes/origin/develop");
  });

  it("can be changed to a branch that exists, and connecting again keeps your pick", async () => {
    const { repo, origin } = makeRepo(root);
    git(origin, "branch", "develop", "main");
    const db = openDb(":memory:");
    const app = createApp({ token: "t", hosts: allowedHosts(4545), version: "test", db });
    const call = async <T>(method: string, url: string, body: unknown) => {
      const r = await app.request(`/api${url}`, { method, headers: { host: "127.0.0.1:4545", [TOKEN_HEADER]: "t", "content-type": "application/json" }, body: JSON.stringify(body) });
      return { status: r.status, json: (await r.json()) as T };
    };
    const connect = async () => ((await call<ConnectResponse>("POST", "/tables", { path: repo })).json as { table: TableInfo }).table;
    const table = await connect();
    expect(table.baseBranch).toBe("main");
    for (const bad of ["nope", "--force", "a b", "rt/1-x"]) expect((await call("PATCH", `/tables/${table.id}`, { baseBranch: bad })).status, bad).toBe(400);
    expect(await call("PATCH", `/tables/${table.id}`, { baseBranch: "develop" })).toMatchObject({ status: 200, json: { baseBranch: "develop" } });
    expect((await connect()).baseBranch).toBe("develop");
    db.close();
  });

  it("that isn't there is named, with where to pick another", async () => {
    const { repo } = makeRepo(root);
    await expect(prepareWorktree({ repoPath: repo, baseBranch: "gone", dataDir: root, tableId: 1, taskId: 1, title: "x" })).rejects.toThrow(/no branch called "gone"\. Pick the base branch in Table settings/);
  });
});
