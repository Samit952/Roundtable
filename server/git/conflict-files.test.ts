import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TaskInfo } from "../../shared/types.js";
import { git, world } from "../world.kit.js";

vi.setConfig({ testTimeout: 60_000 });

let w: ReturnType<typeof world>;
afterEach(() => (vi.unstubAllEnvs(), w.close()));

/** Files on main, a task that changed them (`js`) and has a pull request, and a commit on main that changed them too. */
async function conflicting(files: Record<string, string>, js: string, onMain: (put: (file: string, text: string) => void, git: (...a: string[]) => void) => void): Promise<TaskInfo> {
  w = world({ files });
  const t = await w.run(w.task("Work").id, js);
  expect(t).toMatchObject({ state: "review", prUrl: expect.any(String) as string });
  onMain(
    (file, text) => {
      mkdirSync(path.dirname(path.join(w.repo, file)), { recursive: true });
      writeFileSync(path.join(w.repo, file), text);
    },
    (...a) => void git(w.repo, ...a),
  );
  git(w.repo, "add", "-A");
  git(w.repo, "commit", "-q", "-m", "on main");
  git(w.repo, "push", "-q", "origin", "main");
  w.github.mergeable = "dirty";
  return t;
}
/** The look that finds the conflict, and the seat's try at it. */
async function look(t: TaskInfo, js: string): Promise<TaskInfo> {
  w.seat(js);
  await w.checks.tick();
  return w.settle(t.id);
}
const onGitHub = (t: TaskInfo, file: string) => git(w.origin, "show", `${t.branch ?? ""}:${file}`);
/** GitHub's branch holds main, so the pull request can be merged. */
const hasMain = (t: TaskInfo) => git(w.origin, "rev-list", "--count", "main", "--not", t.branch ?? "") === "0";
const RESOLVE = `for (const f of fs.readdirSync(".", { recursive: true })) if (!/^(\\.git|\\.roundtable)/.test(f) && fs.statSync(f).isFile()) { const s = fs.readFileSync(f, "utf8"); if (/^<{7}/m.test(s)) fs.writeFileSync(f, s.replace(/<{7}[^\\n]*\\n([\\s\\S]*?)={7}\\n([\\s\\S]*?)>{7}[^\\n]*\\n/g, "$1$2")); }`;

describe("a conflict in a file with any name", () => {
  it.each(["menü.md", "日本 語.md", ...(process.platform === "win32" ? [] : ['a "b".md'])])("is seen while its markers are left: %s", async (name) => {
    const t = await conflicting({ [name]: "one\n" }, `put(${JSON.stringify(name)}, "mine\\n");`, (put) => put(name, "theirs\n"));
    expect(await look(t, `put("other.txt", "x");`)).toMatchObject({ state: "review" });
    expect(w.log(t.id)).toContain(`conflict markers are still in ${name}, so the merge isn't done`);
    expect(onGitHub(t, name)).toBe("mine");
    await look(t, `if (task.includes("- ${name.replaceAll('"', '\\"')}\\n")) { ${RESOLVE} }`);
    expect(onGitHub(t, name)).toBe("mine\ntheirs");
    expect(hasMain(t)).toBe(true);
  });
});

describe("a conflict in many files", () => {
  it("names every one, and none goes out with its markers", async () => {
    const names = Array.from({ length: 35 }, (_, i) => `f${String(i + 1).padStart(2, "0")}.txt`);
    const t = await conflicting(Object.fromEntries(names.map((n) => [n, "one\n"])), names.map((n) => `put("${n}", "mine\\n");`).join(""), (put) => names.forEach((n) => put(n, "theirs\n")));
    // The seat fixes 30 of them and commits the merge itself.
    await look(t, `put("listed.txt", String((task.match(/^- f\\d\\d\\.txt$/gm) ?? []).length)); for (const n of ${JSON.stringify(names.slice(0, 30))}) put(n, "both\\n"); sh("add", "-A"); sh("commit", "-m", "merge");`);
    expect(w.get(t.id).state).toBe("needs_you");
    expect(git(w.folder(t.id), "show", "HEAD:listed.txt")).toBe("35");
    expect(w.log(t.id)).toMatch(/conflict markers are still in f31\.txt, f32\.txt, f33\.txt, f34\.txt, f35\.txt/);
  });
});

describe("a ======= line that belongs in the file", () => {
  const readme = (install: string) => `Demo\n\nInstall\n=======\n${install}\n\nLicense\n=======\nMIT\n`;

  it("doesn't stop a finished merge", async () => {
    const t = await conflicting({ "README.md": readme("run it") }, `put("README.md", ${JSON.stringify(readme("run a"))});`, (put) => put("README.md", readme("run b")));
    expect(await look(t, `put("README.md", ${JSON.stringify(readme("run a and b"))});`)).toMatchObject({ state: "review" });
    expect(onGitHub(t, "README.md")).toContain("run a and b");
    expect(hasMain(t)).toBe(true);
  });

  it("is told apart from one that was left over", async () => {
    const t = await conflicting({ "README.md": readme("run it") }, `put("README.md", ${JSON.stringify(readme("run a"))});`, (put) => put("README.md", readme("run b")));
    await look(t, `put("README.md", ${JSON.stringify(readme("run a\n=======\nrun b"))});`);
    expect(w.log(t.id)).toMatch(/conflict markers are still in README\.md/);
    expect(onGitHub(t, "README.md")).not.toContain("run b");
  });
});

describe("a conflict settled with this branch's version", () => {
  it.each([["and added", `sh("add", "-A");`], ["and only saved", ""]])("finishes the merge (%s)", async (_n, add) => {
    const t = await conflicting({ "a.txt": "one\n" }, `put("a.txt", "mine\\n");`, (put) => put("a.txt", "theirs\n"));
    expect(await look(t, `put("a.txt", "mine\\n"); ${add}`)).toMatchObject({ state: "review" });
    expect(hasMain(t)).toBe(true);
    expect(onGitHub(t, "a.txt")).toBe("mine");
  });

  it("is finished at the next look when an earlier run left the merge open", async () => {
    const t = await conflicting({ "a.txt": "one\n" }, `put("a.txt", "mine\\n");`, (put) => put("a.txt", "theirs\n"));
    const dir = w.folder(t.id);
    git(dir, "fetch", "-q", "origin");
    expect(() => git(dir, "merge", "origin/main")).toThrow();
    writeFileSync(path.join(dir, "a.txt"), "mine\n");
    git(dir, "add", "-A");
    expect(await look(t, "")).toMatchObject({ state: "review" });
    expect(hasMain(t)).toBe(true);
    expect(w.asked).toHaveLength(1);
  });
});

describe("a pull request that conflicts again and again", () => {
  it("gets its tries back with every fix that passed the check", async () => {
    const t = await conflicting({ "a.txt": "one\n" }, `put("a.txt", "mine\\n");`, (put) => put("a.txt", "theirs 0\n"));
    for (let i = 1; i <= 3; i++) {
      expect(await look(t, `put("a.txt", "mine and ${i}\\n");`)).toMatchObject({ state: "review", round: i + 1 });
      expect(hasMain(t)).toBe(true);
      expect(w.log(t.id)).not.toMatch(/It waits for you/);
      writeFileSync(path.join(w.repo, "a.txt"), `theirs ${i}\n`);
      git(w.repo, "commit", "-q", "-am", "main again");
      git(w.repo, "push", "-q", "origin", "main");
    }
    for (let i = 0; i < 3; i++) await look(t, "");
    expect(w.log(t.id)).toMatch(/conflicts with main, after 2 tries to fix it\. It waits for you/);
  });
});

describe("a conflict without marker lines", () => {
  const PNG = "\\u0000\\u0001";
  const cases = {
    "both changed a picture": {
      files: { "logo.png": "\u0000\u0001one" }, js: `put("logo.png", "${PNG}mine");`, main: (put: (f: string, t: string) => void) => put("logo.png", "\u0000\u0001theirs"),
      said: /- logo\.png: .*changed on both sides.*\.roundtable\/theirs\/logo\.png/, decide: `fs.copyFileSync(".roundtable/theirs/logo.png", "logo.png");`, file: "logo.png", then: "\u0000\u0001theirs",
    },
    "main deleted what the task changed": {
      files: { "a.txt": "one\n" }, js: `put("a.txt", "mine\\n");`, main: (_p: unknown, g: (...a: string[]) => void) => g("rm", "-q", "a.txt"),
      said: /- a\.txt: deleted on main, changed on this branch/, decide: `fs.rmSync("a.txt");`, file: "a.txt", then: null,
    },
    "the task deleted what main changed": {
      files: { "a.txt": "one\n", "b.txt": "b\n" }, js: `fs.rmSync("a.txt");`, main: (put: (f: string, t: string) => void) => put("a.txt", "theirs\n"),
      said: /- a\.txt: deleted on this branch, changed on main/, decide: `put(".roundtable/DECIDED.md", "- \`a.txt\`: kept main's version.\\n");`, file: "a.txt", then: "theirs",
    },
  };

  it.each(Object.entries(cases))("waits until somebody decided: %s", async (_n, c) => {
    const t = await conflicting(c.files, c.js, c.main);
    // A seat that decides nothing doesn't settle it.
    expect(await look(t, `put("other.txt", "x"); fs.writeFileSync(${JSON.stringify(path.join(w.root, "task.md"))}, task);`)).toMatchObject({ state: "review" });
    const told = git(w.root, "hash-object", "task.md") && (await import("node:fs")).readFileSync(path.join(w.root, "task.md"), "utf8");
    expect(told).toMatch(c.said);
    expect(told).not.toMatch(/Delete the three marker lines/);
    expect(w.log(t.id)).toMatch(new RegExp(`nobody decided which version of ${c.file.replace(".", "\\.")} to keep, so the merge isn't done`));
    expect(hasMain(t)).toBe(false);

    expect(await look(t, c.decide)).toMatchObject({ state: "review" });
    expect(hasMain(t)).toBe(true);
    if (c.then === null) expect(() => onGitHub(t, c.file)).toThrow();
    else expect(onGitHub(t, c.file)).toBe(c.then);
    expect(existsSync(path.join(w.folder(t.id), "other.txt"))).toBe(true);
  });

  it("reaches the seat too when the fix was cut off right after the merge began", async () => {
    const t = await conflicting({ "a.txt": "one\n" }, `put("a.txt", "mine\\n");`, (_p, g) => g("rm", "-q", "a.txt"));
    const dir = w.folder(t.id);
    git(dir, "fetch", "-q", "origin");
    expect(() => git(dir, "merge", "origin/main")).toThrow();
    await look(t, `if (/- a\\.txt: deleted on main/.test(task)) fs.rmSync("a.txt");`);
    expect(hasMain(t)).toBe(true);
    expect(() => onGitHub(t, "a.txt")).toThrow();
  });

  it.skipIf(process.platform === "win32")("waits until somebody decided: both changed where a link leads", async () => {
    const link = (to: string) => `fs.rmSync("now", { force: true }); fs.symlinkSync(${JSON.stringify(to)}, "now");`;
    const t = await conflicting({ "v1/a": "1\n", "v2/a": "2\n", "v3/a": "3\n", now: "x\n" }, link("v2"), () => (rmSync(path.join(w.repo, "now")), symlinkSync("v3", path.join(w.repo, "now"))));
    await look(t, `put("other.txt", "x");`);
    expect(w.log(t.id)).toMatch(/nobody decided which version of now to keep/);
    expect(hasMain(t)).toBe(false);
    await look(t, `${link("v3")} put("other.txt", "y");`);
    expect(onGitHub(t, "now")).toBe("v3");
    expect(hasMain(t)).toBe(true);
  });

  it("waits until somebody decided: both moved a submodule", async () => {
    w = world();
    const lib = path.join(w.root, "lib");
    git(w.root, "init", "-q", "-b", "main", lib);
    const version = (name: string) => {
      git(lib, "checkout", "-q", "-B", name, ...(name === "main" ? [] : ["main"]));
      git(lib, "-c", "user.name=Lib", "-c", "user.email=lib@example.com", "commit", "-q", "--allow-empty", "-m", name);
      return git(lib, "rev-parse", "HEAD");
    };
    version("main");
    const mine = version("two");
    const theirs = version("three");
    git(lib, "checkout", "-q", "main");
    const sub = path.join(w.repo, "lib");
    vi.stubEnv("GIT_ALLOW_PROTOCOL", "file");
    const inside = `spawnSync("git", ["checkout", "-q", process.env.TO], { cwd: "lib" });`;
    git(w.repo, "submodule", "--quiet", "add", lib, "lib");
    git(w.repo, "commit", "-q", "-m", "a library");
    git(w.repo, "push", "-q", "origin", "main");
    const t = await w.run(w.task("Work").id, inside.replace("process.env.TO", JSON.stringify(mine)));
    expect(t.state).toBe("review");
    git(sub, "checkout", "-q", theirs);
    git(w.repo, "commit", "-q", "-am", "newer library");
    git(w.repo, "push", "-q", "origin", "main");
    w.github.mergeable = "dirty";
    const at = () => git(w.origin, "rev-parse", `${t.branch ?? ""}:lib`);

    await look(t, `fs.writeFileSync(${JSON.stringify(path.join(w.root, "task.md"))}, task);`);
    expect(readFileSync(path.join(w.root, "task.md"), "utf8")).toContain(`- lib: a submodule that both sides moved to another commit. The folder has this branch's one. The one from main is ${theirs}`);
    expect(w.log(t.id)).toMatch(/nobody decided which version of lib to keep/);
    expect([at(), hasMain(t)]).toEqual([mine, false]);
    await look(t, inside.replace("process.env.TO", JSON.stringify(theirs)));
    expect([at(), hasMain(t)]).toEqual([theirs, true]);
  });
});

describe("marker lines that look different", () => {
  it.each([
    ["in a file that both sides renamed", { "a.txt": "1\n2\n3\n4\n5\n6\n" }, `sh("mv", "a.txt", "mine.txt"); put("mine.txt", "mine\\n2\\n3\\n4\\n5\\n6\\n");`, "a.txt", "theirs.txt", "mine.txt"],
    ["in a project that has longer ones", { ".gitattributes": "*.txt conflict-marker-size=12\n", "a.txt": "1\n" }, `put("a.txt", "mine\\n");`, "a.txt", "a.txt", "a.txt"],
    ["in a UTF-16 file", { ".gitattributes": "*.txt text working-tree-encoding=UTF-16LE\n" }, `fs.writeFileSync("a.txt", Buffer.from("mine\\n", "utf16le"));`, null, "a.txt", "a.txt"],
  ])("stop the merge while one is left: %s", async (name, files, js, from, to, file) => {
    const utf16 = name.includes("UTF-16");
    const t = await conflicting(files as unknown as Record<string, string>, js, (put, g) => {
      if (from && from !== to) g("mv", from, to);
      if (utf16) writeFileSync(path.join(w.repo, to), Buffer.from("theirs\n", "utf16le"));
      else put(to, from === to ? "theirs\n" : "theirs\n2\n3\n4\n5\n6\n");
    });
    await look(t, `put(".roundtable/DECIDED.md", "- a.txt, mine.txt, theirs.txt: looked at.\\n"); fs.writeFileSync(${JSON.stringify(path.join(w.root, "task.md"))}, task);`);
    expect(w.log(t.id)).toContain(`conflict markers are still in ${file}`);
    expect(readFileSync(path.join(w.root, "task.md"), "utf8")).toMatch(new RegExp(`- ${file}(?:\\n|: .*take the marker lines out)`));
    expect(hasMain(t)).toBe(false);
  });
});

describe("a new file in a folder that the task split in two", () => {
  it("stays where main made it, and stops nothing", async () => {
    const text = (n: number) => `${n}\n`.repeat(20);
    const t = await conflicting({ "d/1": text(1), "d/2": text(2) }, `sh("mv", "d/1", "one"); fs.mkdirSync("e"); fs.mkdirSync("f"); sh("mv", "one", "e/1"); sh("mv", "d/2", "f/2");`, (put) => put("d/new", "new\n"));
    expect(await look(t, "")).toMatchObject({ state: "review", round: 1 });
    expect(hasMain(t)).toBe(true);
    expect(onGitHub(t, "d/new")).toBe("new");
  });
});

describe("a conflict your git remembers a fix for", () => {
  it("still goes to the seat, with that fix in the file", async () => {
    const t = await conflicting({ "a.txt": "one\n" }, `put("a.txt", "mine\\n");`, (put) => put("a.txt", "theirs\n"));
    for (const k of ["rerere.enabled", "rerere.autoupdate"]) git(w.repo, "config", k, "true");
    git(w.repo, "checkout", "-q", "-b", "try", t.branch ?? "");
    expect(() => git(w.repo, "merge", "-q", "main")).toThrow();
    writeFileSync(path.join(w.repo, "a.txt"), "both\n");
    git(w.repo, "commit", "-q", "-am", "solved");
    git(w.repo, "checkout", "-q", "main");
    expect(await look(t, "")).toMatchObject({ state: "review", round: 2 });
    expect(onGitHub(t, "a.txt")).toBe("both");
    expect(hasMain(t)).toBe(true);
  });
});
