import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import type { CheckItem, ConnectResponse, TableInfo, TablesResponse } from "../../shared/types.js";
import { createApp } from "../app.js";
import { openDb } from "../db/index.js";
import { listTables } from "../db/tables.js";
import { parsePrUrl } from "../git/github.js";
import { parseGithubRepo, githubRepoFromRemote } from "../git/repo.js";
import { prepareWorktree } from "../git/worktrees.js";
import { TOKEN_HEADER, allowedHosts, generateToken } from "../security.js";

const token = generateToken();
const fakeCheck: CheckItem = { id: "git", label: "Git", optional: false, status: "ok", detail: "Found" };
const db = openDb(":memory:");
const app = createApp({
  token,
  hosts: allowedHosts(4545),
  version: "0.0.0-test",
  db,
  deps: { detectAll: async () => [fakeCheck], detectOne: async () => fakeCheck, pickFolder: async () => null },
});
const headers = { host: "127.0.0.1:4545", [TOKEN_HEADER]: token, "content-type": "application/json" };

async function call<T>(method: string, url: string, body?: unknown): Promise<{ status: number; json: T }> {
  const res = await app.request(`/api${url}`, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: res.status, json: (await res.json()) as T };
}

// Paths with spaces, like OneDrive\Desktop\My Projects\...
const root = mkdtempSync(path.join(tmpdir(), "rt tables test "));
afterAll(() => {
  db.close();
  rmSync(root, { recursive: true, force: true });
});

function gitInit(dir: string, remote?: string): void {
  mkdirSync(dir, { recursive: true });
  spawnSync("git", ["init", "-b", "main", dir], { stdio: "ignore" });
  if (remote) spawnSync("git", ["-C", dir, "remote", "add", "origin", remote], { stdio: "ignore" });
}

describe("GitHub URL parsing", () => {
  it("accepts https, ssh and owner/repo", () => {
    expect(parseGithubRepo("https://github.com/owner/repo")).toEqual({ owner: "owner", repo: "repo" });
    expect(parseGithubRepo("https://github.com/a/b.git")).toEqual({ owner: "a", repo: "b" });
    expect(parseGithubRepo("git@github.com:a/b-c.git")).toEqual({ owner: "a", repo: "b-c" });
    expect(parseGithubRepo("a/b.js")).toEqual({ owner: "a", repo: "b.js" });
  });

  it("rejects anything else", () => {
    for (const bad of [
      "--upload-pack=calc",
      "-a/b",
      "https://gitlab.com/a/b",
      "http://github.com/a/b",
      "https://github.com/a/b/tree/main",
      "https://github.com/a/..",
      "file:///C:/x",
      "a/b c",
      "",
    ]) {
      expect(parseGithubRepo(bad), bad).toBeNull();
    }
  });

  it("reads owner/name from an origin remote", () => {
    expect(githubRepoFromRemote("https://github.com/a/b.git\n")).toBe("a/b");
    expect(githubRepoFromRemote("git@github.com:a/b.git")).toBe("a/b");
    expect(githubRepoFromRemote("https://gitlab.com/a/b.git")).toBeNull();
  });

  it("reads every form of address git takes for GitHub", () => {
    for (const url of [
      "https://you@github.com/me/demo.git",
      "https://you:x@github.com/me/demo",
      "http://github.com/me/demo.git",
      "https://GitHub.com/me/demo.git/",
      "https://www.github.com/me/demo",
      "ssh://git@github.com/me/demo.git",
      "ssh://git@ssh.github.com:443/me/demo.git",
      "git@GitHub.com:me/demo.git",
      "github.com:me/demo.git",
      "git@github.com:/me/demo.git",
      "git@github.com-work:me/demo.git",
      "git://github.com/me/demo.git",
    ]) {
      expect(githubRepoFromRemote(url), url).toBe("me/demo");
    }
    expect(githubRepoFromRemote("https://github.com/me_corp/demo.git")).toBe("me_corp/demo");
    expect(parsePrUrl("https://github.com/me_corp/demo/pull/7")).toEqual({ repo: "me_corp/demo", number: 7 });
    for (const url of ["me/demo", "C:\\Code\\me\\demo", "C:/me/demo", "/srv/github.com/me/demo", "../github.com/me/demo", "https://notgithub.com/me/demo", "https://github.com.example.org/me/demo", "https://example.org/github.com/me/demo", "git@example.org:github.com/me/demo", "https://github.com/me", "https://github.com/me/demo/tree/main"]) {
      expect(githubRepoFromRemote(url), url).toBeNull();
    }
  });
});

describe("tables API", () => {
  it("connects a git repo and saves the five seats with A5 roles", async () => {
    const dir = path.join(root, "My Site");
    gitInit(dir, "https://github.com/someone/my-site.git");
    const { status, json } = await call<ConnectResponse>("POST", "/tables", { path: dir });
    expect(status).toBe(200);
    if (!("table" in json)) throw new Error("expected a table");
    expect(json.table).toMatchObject({ name: "My Site", githubRepo: "someone/my-site", baseBranch: "main", chairSeat: "claude" });
    expect(path.resolve(json.table.path).toLowerCase()).toBe(path.resolve(dir).toLowerCase());
    expect(json.table.seats.map((s) => s.seat)).toEqual(["claude", "agy", "codex"]);
    expect(json.table.seats.find((s) => s.seat === "claude")?.role).toBe("Website and app code");
    expect(json.table.seats.every((s) => s.enabled)).toBe(true);
    expect(json.table.autoMerge).toBe(false);
  });

  it("connecting the same folder (or a subfolder) again returns the same table", async () => {
    const dir = path.join(root, "My Site");
    mkdirSync(path.join(dir, "sub"), { recursive: true });
    const a = await call<ConnectResponse>("POST", "/tables", { path: path.join(dir, "sub") });
    const list = await call<TablesResponse>("GET", "/tables");
    expect("table" in a.json && a.json.table.name).toBe("My Site");
    expect(list.json.tables).toHaveLength(1);
  });

  it("strips the quotes Explorer's 'Copy as path' adds", async () => {
    const dir = path.join(root, "My Site");
    const r = await call<ConnectResponse>("POST", "/tables", { path: `"${dir}"` });
    expect(r.status).toBe(200);
    expect("table" in r.json).toBe(true);
  });

  it("a folder that isn't a repo answers needsInit, and init makes it one", async () => {
    const dir = path.join(root, "Plain Folder");
    mkdirSync(dir, { recursive: true });
    const first = await call<ConnectResponse>("POST", "/tables", { path: dir });
    expect(first.json).toMatchObject({ needsInit: true });
    const init = await call<ConnectResponse>("POST", "/tables/init", { path: dir });
    expect(init.status).toBe(200);
    if (!("table" in init.json)) throw new Error("expected a table");
    expect(init.json.table).toMatchObject({ name: "Plain Folder", githubRepo: null, baseBranch: "main" });
  });

  it("makes a folder a repo that tasks can start in, without its secrets and tool folders", async () => {
    const dir = path.join(root, "Plain Site");
    for (const [f, text] of Object.entries({ "index.html": "<h1>Hi</h1>", ".env": "KEY=x", ".env.example": "KEY=", "certs/my key [1].pem": "x", ".npmrc": "legacy-peer-deps=true\n", "api/.npmrc": "//registry.npmjs.org/:_authToken=x", "node_modules/a/index.js": "1", "lib/tool/README.md": "x" })) {
      mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
      writeFileSync(path.join(dir, f), text);
    }
    spawnSync("git", ["init", "-q", path.join(dir, "lib", "tool")]);
    const r = await call<ConnectResponse>("POST", "/tables/init", { path: dir });
    expect(r.json).toMatchObject({ table: { name: "Plain Site", baseBranch: "main" }, leftOut: [".env", "api/.npmrc", "certs/my key [1].pem", "lib/tool"] });
    const git = (...args: string[]) => spawnSync("git", ["-C", dir, ...args], { encoding: "utf8" }).stdout.trim();
    expect(git("ls-tree", "-r", "--name-only", "HEAD").split("\n")).toEqual([".env.example", ".npmrc", "index.html"]);
    // The folder looks the same: nothing new in it, nothing waiting to be added.
    expect(git("status", "--porcelain")).toBe("");
    expect(readdirSync(dir).sort()).toEqual([".env", ".env.example", ".git", ".npmrc", "api", "certs", "index.html", "lib", "node_modules"]);
    if (!("table" in r.json)) throw new Error("expected a table");
    const wt = await prepareWorktree({ repoPath: r.json.table.path, baseBranch: "main", dataDir: path.join(root, "data"), tableId: r.json.table.id, taskId: 1, title: "Footer" });
    expect(existsSync(path.join(wt.path, "index.html"))).toBe(true);
  });

  it("offers the first commit for a repo that has none", async () => {
    const dir = path.join(root, "Only git init");
    gitInit(dir);
    expect((await call<ConnectResponse>("POST", "/tables", { path: dir })).json).toMatchObject({ needsInit: true, isRepo: true });
    expect((await call<ConnectResponse>("POST", "/tables/init", { path: dir })).json).toMatchObject({ table: { name: "Only git init" } });
    expect((await call<ConnectResponse>("POST", "/tables", { path: dir })).json).toMatchObject({ table: { name: "Only git init" } });
  });

  it("leaves secrets out of it that you had added already", async () => {
    const dir = path.join(root, "Added");
    mkdirSync(path.join(dir, "node_modules", "a"), { recursive: true });
    for (const f of ["index.html", ".env", "node_modules/a/i.js", "node_modules/a/ca.pem"]) writeFileSync(path.join(dir, f), "KEY=x");
    const git = (...args: string[]) => spawnSync("git", ["-C", dir, ...args], { encoding: "utf8" }).stdout.trim();
    gitInit(dir);
    git("add", "-A");
    expect((await call<ConnectResponse>("POST", "/tables/init", { path: dir })).json).toMatchObject({ leftOut: [".env"] });
    expect(git("ls-tree", "-r", "--name-only", "HEAD")).toBe("index.html");
    expect([existsSync(path.join(dir, ".env")), existsSync(path.join(dir, "node_modules", "a", "i.js")), git("status", "--porcelain")]).toEqual([true, true, ""]);
  });

  it("says what to do when git doesn't know you, and the click works after that", async () => {
    const dir = path.join(root, "Nameless");
    mkdirSync(dir);
    vi.stubEnv("GIT_CONFIG_PARAMETERS", "'user.useConfigOnly=true' 'user.email='");
    vi.stubEnv("GIT_CONFIG_GLOBAL", path.join(root, "no-settings"));
    const r = await call<{ error: string }>("POST", "/tables/init", { path: dir });
    vi.unstubAllEnvs();
    expect([r.status, r.json.error]).toEqual([400, expect.stringMatching(/doesn't know your name and email yet/)]);
    expect(existsSync(path.join(dir, ".git"))).toBe(false);
    expect((await call("POST", "/tables/init", { path: dir })).status).toBe(200);
  });

  it("rejects a missing folder and a relative path", async () => {
    const missing = await call<{ error: string }>("POST", "/tables", { path: path.join(root, "nope") });
    expect(missing.status).toBe(400);
    expect(missing.json.error).toMatch(/No folder/);
    const rel = await call<{ error: string }>("POST", "/tables", { path: "relative\\dir" });
    expect(rel.status).toBe(400);
  });

  it("clone refuses a non-GitHub link before running git", async () => {
    const r = await call<{ error: string }>("POST", "/tables/clone", { url: "--upload-pack=calc", parentDir: root });
    expect(r.status).toBe(400);
    expect(r.json.error).toMatch(/GitHub/);
  });

  it("clone refuses a destination that exists and isn't empty", async () => {
    mkdirSync(path.join(root, "taken", "repo", "x"), { recursive: true });
    const clash = await call<{ error: string }>("POST", "/tables/clone", { url: "a/repo", parentDir: path.join(root, "taken") });
    expect(clash.status).toBe(400);
    expect(clash.json.error).toMatch(/already exists/);
  });

  it("saves the Chair and roles, and refuses a Chair that's turned off", async () => {
    const { json } = await call<TablesResponse>("GET", "/tables");
    const table = json.tables[0] as TableInfo;
    const seats = table.seats.map((s) => (s.seat === "agy" ? { ...s, role: "Reels" } : s));
    const ok = await call<TableInfo>("PATCH", `/tables/${table.id}`, { chairSeat: "codex", seats });
    expect(ok.status).toBe(200);
    expect(ok.json.chairSeat).toBe("codex");
    expect(ok.json.seats.find((s) => s.seat === "agy")?.role).toBe("Reels");
    // The Antigravity CLI takes no request on stdin, so it can't be the Chair.
    const agy = await call<{ error: string }>("PATCH", `/tables/${table.id}`, { chairSeat: "agy" });
    expect(agy.status).toBe(400);

    const off = seats.map((s) => (s.seat === "claude" ? { ...s, enabled: false } : s));
    const bad = await call<{ error: string }>("PATCH", `/tables/${table.id}`, { chairSeat: "claude", seats: off });
    expect(bad.status).toBe(400);
    const notChair = await call<{ error: string }>("PATCH", `/tables/${table.id}`, { chairSeat: "gemini-app" });
    expect(notChair.status).toBe(400);
  });

  it("serves the checklist", async () => {
    const r = await call<{ checks: CheckItem[] }>("GET", "/checks");
    expect(r.json.checks).toEqual([fakeCheck]);
    expect((await call("GET", "/checks/nope")).status).toBe(404);
  });
});

describe("demo mode", () => {
  it("connects, makes and clones no project of yours", async () => {
    const demoDb = openDb(":memory:");
    const demo = createApp({ token, hosts: allowedHosts(4545), version: "0.0.0-test", db: demoDb, demo: true });
    const mine = path.join(root, "Mine");
    const plain = path.join(root, "Mine, no git");
    gitInit(mine);
    mkdirSync(plain);
    for (const [url, body] of [["/tables", { path: mine }], ["/tables/init", { path: plain }], ["/tables/clone", { url: "a/b", parentDir: root }]] as const) {
      const r = await demo.request(`/api${url}`, { method: "POST", headers, body: JSON.stringify(body) });
      expect([url, r.status, ((await r.json()) as { error: string }).error]).toEqual([url, 403, expect.stringContaining("Demo mode has one made-up project")]);
    }
    expect(listTables(demoDb)).toHaveLength(0);
    expect(existsSync(path.join(plain, ".git"))).toBe(false);
    demoDb.close();
  });
});
