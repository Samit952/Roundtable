import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { git, makeRepo, world } from "../world.kit.js";
import { KeyReader, beforePush } from "./before-push.js";
import { excludeRoundtableDir } from "./worktrees.js";
import { knownKeys } from "./known-keys.js";

vi.setConfig({ testTimeout: 60_000 });

// Made up, and put together here so no file holds one whole.
const KEY = ["sk", "ant", "api03", "Q7dR2mZk9LpX4vTb8NcY1wJs"].join("-");
const PEM = (kind = "") => [`-----BEGIN ${kind}PRIVATE KEY-----`, "MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7", "-----END PRIVATE KEY-----"].join("\n");

let w: ReturnType<typeof world> | null = null;
afterEach(() => (w?.close(), (w = null)));

describe("known keys", () => {
  it("knows a key by its shape", () => {
    const b64 = (v: object) => Buffer.from(JSON.stringify(v)).toString("base64url");
    const jwt = (claims: object) => [b64({ alg: "HS256", typ: "JWT" }), b64(claims), "c2lnbmF0dXJlc2lnbmF0dXJl"].join(".");
    const keys = [KEY, `ghp_${"a1B2".repeat(9)}`, `AKIA${"Q7DR2MZK9LPX4VTB"}`, `sk_live_${"a1B2c3".repeat(4)}`, `glpat-${"a1B2c".repeat(4)}`, `sk-proj-${"a1B2c3".repeat(8)}`, jwt({ role: "service_role" }), `sb_secret_${"a1B2c3".repeat(5)}`, `dop_v1_${"0a1b2c3d".repeat(8)}`];
    for (const k of keys) expect(knownKeys(`const x = "${k}";`), k.slice(0, 8)).toHaveLength(1);
    expect(knownKeys(`token: "${jwt({ role: "anon" })}"`)).toEqual([]);
    expect(knownKeys(`token: "${jwt({ sub: "1", exp: 1_000_000_000 })}"`)).toEqual([]);
    // The one on jwt.io, that docs and tests copy.
    expect(knownKeys(`token: "${jwt({ sub: "1234567890", name: "John Doe", iat: 1516239022 })}"`)).toEqual([]);
  });

  it("leaves ordinary code and placeholders alone", () => {
    for (const line of ["const apiKey = process.env.API_KEY;", 'class="sk-loading-spinner-container-wrapper"', 'KEY="sk-ant-xxxxxxxxxxxxxxxxxxxxxxxx"', "ghp_your-token-here", 'if (text.includes("-----BEGIN PRIVATE KEY-----")) return;', "token = getToken(user)"]) {
      expect(knownKeys(line), line).toEqual([]);
    }
  });

  it("reads added lines only, with the file and line, also in a merge and in quoted names", () => {
    const r = new KeyReader();
    const patch = ["\x01message", "", "\x01", 'diff --git "a/caf\\303\\251.ts" "b/caf\\303\\251.ts"', "--- /dev/null", '+++ "b/caf\\303\\251.ts"', "@@ -0,0 +10,2 @@", "+ok", `+k = "${KEY}"`, "@@ -40 +41,0 @@", `-old = "${KEY}2"`];
    const merge = ["\x01m", "\x01", "diff --cc a.ts", "--- a/a.ts", "+++ b/a.ts", "@@@ -2,0 -2,0 +2,2 @@@", "+++ b/fake.ts", `++k = "${KEY}3"`];
    for (const l of [...patch, ...merge]) r.push(l);
    expect(r.found.map((f) => [f.file, f.line])).toEqual([["café.ts", 11], ["a.ts", 3]]);
  });

  it("takes a private key block, not a mention of one", () => {
    const read = (text: string) => {
      const r = new KeyReader();
      for (const l of ["\x01\n\x01", "diff --git a/k b/k", "+++ b/k.txt", "@@ -0,0 +1,9 @@"].join("\n").split("\n")) r.push(l);
      for (const l of text.split("\n")) r.push(`+${l}`);
      return r.found.map((f) => f.line);
    };
    expect(read(PEM())).toEqual([1]);
    expect(read(PEM("RSA "))).toEqual([1]);
    expect(read('const HEAD = "-----BEGIN PRIVATE KEY-----";\nexport const a = 1;\nexport const b = 2;')).toEqual([]);
  });
});

describe("the look before a push", () => {
  it("reads only commits the remote doesn't have, and joins them when just an older one holds a secret", async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), "rt look "));
    try {
      const { repo } = makeRepo(root, { ".npmrc": "save-exact=true\n" });
      await excludeRoundtableDir(repo);
      git(repo, "checkout", "-q", "-b", "rt/1-x");
      const commit = (file: string, text: string | null) => {
        if (text === null) git(repo, "rm", "-q", file);
        else writeFileSync(path.join(repo, file), text);
        git(repo, "add", "-A");
        git(repo, "commit", "-q", "-m", `change ${file}`);
      };
      commit("a.txt", "a\n");
      const look = (anyway?: string) => beforePush({ worktree: repo, branch: "rt/1-x", base: "origin/main", anyway: anyway ?? null });
      expect(await look()).toEqual({ ok: true, messages: [], tip: git(repo, "rev-parse", "HEAD") });
      commit(".env.example", "API_KEY=\n");
      expect(await look()).toEqual({ ok: true, messages: [], tip: git(repo, "rev-parse", "HEAD") });

      commit("server.pem", "x\n");
      const held = await look();
      expect(held).toMatchObject({ ok: false, hold: { items: [{ file: "server.pem", line: null }] } });
      const key = held.ok ? "" : (held.hold?.key ?? "");
      expect(await look("another")).toMatchObject({ ok: false });
      expect(await look(key)).toMatchObject({ ok: true });
      // The file changed since you were asked: ask again.
      commit("server.pem", "y\n");
      expect(await look(key)).toMatchObject({ ok: false });

      commit("server.pem", null);
      const tree = git(repo, "rev-parse", "HEAD^{tree}");
      const joined = await look();
      expect(joined).toMatchObject({ ok: true, messages: [expect.stringContaining("server.pem")], tip: git(repo, "rev-parse", "HEAD") });
      expect(git(repo, "rev-parse", "HEAD^{tree}")).toBe(tree);
      expect(git(repo, "log", "--format=", "--name-only", "origin/main..rt/1-x").split("\n").sort()).toEqual([".env.example", "a.txt"]);
      expect(git(repo, "status", "--porcelain")).toBe("");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("keeps the merged base and the pushed commits below the joined commit", async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), "rt look "));
    try {
      const { repo } = makeRepo(root);
      const add = (file: string) => (writeFileSync(path.join(repo, file), "x\n"), git(repo, "add", "-A"), git(repo, "commit", "-q", "-m", file), git(repo, "rev-parse", "HEAD"));
      git(repo, "checkout", "-q", "-b", "rt/1-x");
      const pushed = add("one");
      git(repo, "push", "-q", "origin", "rt/1-x");
      git(repo, "checkout", "-q", "main");
      const main = add("two");
      git(repo, "push", "-q", "origin", "main");
      git(repo, "checkout", "-q", "rt/1-x");
      add("id_rsa");
      git(repo, "merge", "-q", "--no-edit", "main");
      git(repo, "rm", "-q", "id_rsa");
      git(repo, "commit", "-q", "-m", "clean");
      expect(await beforePush({ worktree: repo, branch: "rt/1-x", base: "origin/main" })).toMatchObject({ ok: true });
      expect(git(repo, "log", "-1", "--format=%P").split(" ")).toEqual([pushed, main]);
      git(repo, "push", "-q", "origin", "rt/1-x");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("a task whose branch holds a secret", () => {
  it("waits in Needs you with the file named, and goes out once a round took it out", async () => {
    w = world();
    const t = w.task("Make a certificate");
    const held = await w.run(t.id, `put("certs/server.pem", "x"); put("app.js", "1"); sh("add", "-A"); sh("commit", "-m", "work");`);
    expect(held).toMatchObject({ state: "needs_you", prUrl: null, pushHold: { items: [{ file: "certs/server.pem", line: null }] } });
    expect(git(w.origin, "branch", "--list", "rt/*")).toBe("");
    expect(w.log(t.id)).toMatch(/Nothing was pushed[\s\S]*certs\/server\.pem[\s\S]*waits in Needs you/);

    // Approve looks again and stops again.
    expect(await w.checks.approve(t.id)).toMatchObject({ state: "needs_you" });
    w.seat(`put(".roundtable/seen.md", task); fs.rmSync("certs/server.pem");`);
    await w.checks.feedback(t.id, "Leave the certificate out.");
    const done = await w.settle(t.id);
    expect(done).toMatchObject({ state: "review", pushHold: null, prUrl: "https://github.com/me/demo/pull/1" });
    expect(w.published(done.branch ?? "").sort()).toEqual(["README.md", "app.js"]);
    expect(done.round).toBe(2);
  });

  it("names the file and line of a key in the code, never the key, and pushes it only when you say so", async () => {
    w = world();
    const t = w.task("Add a fixture");
    const held = await w.run(t.id, `put("client.js", "// client\\nexport const apiKey = \\"${KEY}\\";\\n");`);
    expect(held).toMatchObject({ state: "needs_you", pushHold: { items: [{ file: "client.js", line: 2 }] } });
    expect(w.log(t.id)).toMatch(/client\.js, line 2: what looks like an Anthropic key/);
    expect(w.log(t.id)).not.toContain(KEY);
    expect(await w.checks.approve(t.id, "not what was shown")).toMatchObject({ state: "needs_you" });
    expect(await w.checks.approve(t.id, held.pushHold?.key)).toMatchObject({ state: "review", pushHold: null });
    expect(w.log(t.id)).toMatch(/You chose to push these anyway: client\.js, line 2/);
  });

  it("leaves a new .env out of the commit and says so", async () => {
    w = world();
    const t = w.task("Needs settings");
    const done = await w.run(t.id, `put(".env", "PASSWORD=hunter2"); put("web/.env.local", "A=1"); put(".env.example", "PASSWORD="); sh("add", ".env");`);
    expect(done.state).toBe("review");
    expect(w.published(done.branch ?? "").sort()).toEqual([".env.example", "README.md"]);
    expect(w.log(t.id)).toMatch(/Left \.env, web\/\.env\.local out of the commit/);
    // Only the .env files are left: nothing more to commit.
    expect((await w.checks.feedback(t.id, "Once more."), await w.settle(t.id)).state).toBe("review");
    expect(w.log(t.id)).not.toMatch(/Couldn't commit/);
  });
});

describe("a task whose files still hold conflict markers", () => {
  const MARKED = "<<<<<<< Updated upstream\\nmine\\n=======\\ntheirs\\n>>>>>>> Stashed changes\\n";

  it("isn't pushed, not on a pass and not on Approve, until a round resolved them", async () => {
    w = world();
    const t = w.task("Change the menu");
    const held = await w.run(t.id, `put("café/menu.md", "# Menu\\n${MARKED}"); sh("add", "-A"); sh("commit", "-m", "work"); put("other.txt", "x");`);
    expect(held).toMatchObject({ state: "needs_you", prUrl: null, pushHold: { items: [{ kind: "conflict", file: "café/menu.md", line: 2 }] } });
    expect(w.log(t.id)).toMatch(/Nothing was pushed\. Some files still hold conflict markers: café\/menu\.md, line 2/);
    expect(await w.checks.approve(t.id)).toMatchObject({ state: "needs_you" });
    expect(git(w.origin, "branch", "--list", "rt/*")).toBe("");

    w.seat(`put("café/menu.md", task.includes("- café/menu.md, line 2") ? "# Menu\\nboth\\n" : "wrong");`);
    await w.checks.feedback(t.id, "Finish the merge.");
    const done = await w.settle(t.id);
    expect(done).toMatchObject({ state: "review", pushHold: null });
    expect(git(w.origin, "show", `${done.branch ?? ""}:café/menu.md`)).toBe("# Menu\nboth");
  });

  it("goes out when the base branch has those lines already, or when you say so", async () => {
    w = world({ files: { "guide.md": "<<<<<<< HEAD\na\n=======\nb\n>>>>>>> main\n" } });
    const a = w.task("Add to the guide");
    expect(await w.run(a.id, `fs.appendFileSync("guide.md", "More.\\n\\nTitle\\n=======\\n<<<<<<<<<< not one\\n");`)).toMatchObject({ state: "review" });
    const b = w.task("Explain conflicts");
    const held = await w.run(b.id, `put("conflicts.md", "${MARKED}");`);
    expect(held.state).toBe("needs_you");
    expect(await w.run(w.task("Rename it").id, `put("renamed.md", "<<<<<<<< HEAD:a.md\\na\\n========\\nb\\n>>>>>>>> main:b.md\\n");`)).toMatchObject({ state: "needs_you" });
    expect(await w.checks.approve(b.id, held.pushHold?.key)).toMatchObject({ state: "review", pushHold: null });
  });
});
