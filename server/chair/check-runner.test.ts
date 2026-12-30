// The check command end to end: a scripted seat in a real git folder, a real `npm`
// that only installs folders of the project itself (no internet), and a scripted Chair.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { listChecks } from "../db/checks.js";
import { listRuns } from "../db/runs.js";
import { updateTable } from "../db/tables.js";
import { git, world } from "../world.kit.js";
import { copyLine } from "./check-runner.js";
import { installsFor } from "./install.js";
import { suggestCheckCommand } from "./suggest-check.js";

let w: ReturnType<typeof world>;
afterEach(() => w.close());

const FAIL = { pass: false, problems: ["Not yet"], feedback_for_seat: "Write ok.txt." };
const PASS = { pass: true, problems: [], feedback_for_seat: "" };
const START = `import fs from "node:fs"; import path from "node:path"; const need = (ok, why) => { if (!ok) { console.error(why); process.exit(1); } };\n`;
const pkg = (name: string, deps: string[] = [], libs = "libs", more: object = {}) => JSON.stringify({ name, version: "1.0.0", ...(deps.length ? { dependencies: Object.fromEntries(deps.map((d) => [d, `file:${libs}/${d}`])) } : {}), ...more }, null, 2);
/** A package that isn't there: installing it fails. */
const GONE = { dependencies: { gone: "file:libs/gone.tgz" } };
/** A library in the project's own folder, so an install needs no internet. */
const lib = (name: string, at = "libs") => ({ [`${at}/${name}/package.json`]: JSON.stringify({ name, version: "1.0.0", type: "module", main: "index.js" }), [`${at}/${name}/index.js`]: `export default "${name}";\n` });
const lock = (name: string, deps: string[], libs = "libs") =>
  JSON.stringify({
    name, version: "1.0.0", lockfileVersion: 3, requires: true,
    packages: Object.assign({ "": { name, version: "1.0.0", dependencies: Object.fromEntries(deps.map((d) => [d, `file:${libs}/${d}`])) } }, ...deps.map((d) => ({ [`${libs}/${d}`]: { name: d, version: "1.0.0" }, [`node_modules/${d}`]: { resolved: `${libs}/${d}`, link: true } }))) as object,
  }, null, 2);
const runCount = (id: number) => listRuns(w.db, id).length;

describe("the folder a check runs in", () => {
  it("keeps what the install and the check made out of the next commit", async () => {
    w = world({ installFirst: true, checkCommand: "node check.mjs", files: { "package.json": pkg("app", ["a"]), ...lib("a"), "docs/index.md": "x\n", "check.mjs": `${START}await import("a"); fs.mkdirSync("docs/coverage", { recursive: true }); fs.writeFileSync("docs/coverage/index.html", "x"); fs.writeFileSync("report.xml", "x"); need(!fs.existsSync("a.txt") || fs.existsSync("ok.txt"), "no ok.txt");\n` } });
    w.answers.splice(0, 1, FAIL, PASS);
    const t = w.task("Two rounds");
    const done = await w.run(t.id, `if (task.includes("Round 2")) put("ok.txt", "ok"); else put("a.txt", "a"); if (task.includes("Round 2") && fs.existsSync("docs/coverage")) put("saw.txt", "coverage");`);
    expect(done).toMatchObject({ state: "review", round: 2 });
    expect([...new Set(w.published(done.branch ?? ""))].sort()).toEqual(["README.md", "a.txt", "check.mjs", "docs/index.md", "libs/a/index.js", "libs/a/package.json", "ok.txt", "package.json"]);
    expect(w.log(t.id)).toMatch(/Took out what the check made and \.gitignore doesn't skip: docs\/coverage\/index\.html, node_modules, package-lock\.json, report\.xml\./);
  });

  it("puts back tracked files the check command changed, and leaves the seat's work alone", async () => {
    w = world({ checkCommand: "node check.mjs", files: { ".gitignore": "build/\n", "check.mjs": `${START}fs.writeFileSync("README.md", "formatted"); fs.rmSync("gone.txt"); fs.mkdirSync("build", { recursive: true }); fs.writeFileSync("build/out.js", "x");\n`, "gone.txt": "here\n" } });
    const t = w.task("Formatter");
    const done = await w.run(t.id, `put("a.txt", "a"); put(".env", "A=1");`);
    expect(done.state).toBe("review");
    const folder = w.folder(t.id);
    // The new .env never goes into a commit, and stays where the seat put it.
    expect(git(folder, "status", "--porcelain")).toBe("?? .env");
    expect(readFileSync(path.join(folder, "README.md"), "utf8")).toBe("# Demo\n");
    // Ignored build output stays, so the next check is quick.
    expect(existsSync(path.join(folder, "build", "out.js"))).toBe(true);
    expect(w.log(t.id)).toMatch(/The check command changed files that git tracks: README\.md, gone\.txt\. They are back/);
  });

  it("has installed packages in no commit, also when .gitignore doesn't name them", async () => {
    w = world({ files: { "libs/b/node_modules/own/index.js": "kept in git\n" } });
    const t = w.task("Installs by itself");
    const done = await w.run(t.id, `put("a.txt", "a"); put("web/node_modules/x/i.js", "x"); put("libs/b/node_modules/own/more.js", "m");`);
    expect(git(w.origin, "ls-tree", "-r", "--name-only", done.branch ?? "").split("\n")).toEqual(["README.md", "a.txt", "libs/b/node_modules/own/index.js", "libs/b/node_modules/own/more.js"]);
    expect(w.log(t.id)).toContain("Left web/node_modules out of the commit: installed packages don't belong in one.");
    w.prs[0]!.merged = true;
    await w.checks.tick();
    expect(w.get(t.id).state).toBe("done");
    expect(w.log(t.id)).toContain("Removed the task's worktree.");
  });

  it.skipIf(process.platform === "win32")("has no link to your own packages in a commit either, and the packages stay", async () => {
    w = world({ files: { ".gitignore": "node_modules/\n" } });
    const yours = path.join(w.repo, "node_modules", "x.js");
    mkdirSync(path.dirname(yours));
    writeFileSync(yours, "yours");
    const t = w.task("Links them");
    const done = await w.run(t.id, `put("a.txt", "a"); fs.symlinkSync(${JSON.stringify(path.dirname(yours))}, "node_modules");`);
    expect(git(w.origin, "ls-tree", "-r", "--name-only", done.branch ?? "").split("\n")).toEqual([".gitignore", "README.md", "a.txt"]);
    w.prs[0]!.merged = true;
    await w.checks.tick();
    expect(w.log(t.id)).toContain("Removed the task's worktree.");
    expect(readFileSync(yours, "utf8")).toBe("yours");
  });

  it("holds none of Roundtable's own files while the check command runs", async () => {
    w = world({ checkCommand: "node check.mjs", files: { "check.mjs": `${START}need(!fs.existsSync(".roundtable"), "Code style issues in .roundtable/TASK.md"); if (fs.existsSync("slow.txt")) { fs.writeFileSync("started", ""); await new Promise((r) => setTimeout(r, 30000)); }\n` } });
    const t = w.task("Tidy");
    expect(await w.run(t.id, `put("a.txt", "a");`)).toMatchObject({ state: "review", round: 1 });
    expect(existsSync(path.join(w.folder(t.id), ".roundtable", "TASK.md"))).toBe(true);

    // Back in place after Stop as well.
    const slow = w.task("Slow");
    w.seat(`put("slow.txt", "s");`);
    w.starter.start(slow.id);
    await vi.waitFor(() => expect(existsSync(path.join(w.folder(slow.id), "started"))).toBe(true), { timeout: 60_000 });
    w.starter.stop(slow.id);
    expect((await w.settle(slow.id)).state).toBe("failed");
    expect(existsSync(path.join(w.folder(slow.id), ".roundtable", "TASK.md"))).toBe(true);
    expect(existsSync(path.join(w.folder(slow.id), "started"))).toBe(false);
  });

  it("gets its task files back at the next start when a check was cut off", async () => {
    w = world({ checkCommand: "node check.mjs", files: { "check.mjs": "" } });
    const t = w.task("Cut off");
    await w.run(t.id, `put("a.txt", "a");`);
    const folder = w.folder(t.id);
    const { renameSync } = await import("node:fs");
    renameSync(path.join(folder, ".roundtable"), `${folder}.roundtable`);
    w.db.prepare("UPDATE tasks SET state = 'checking' WHERE id = ?").run(t.id);
    // The check starts again by itself, so nothing waits for you.
    expect(w.checks.recover()).toBe(0);
    await vi.waitFor(() => expect(existsSync(path.join(folder, ".roundtable", "TASK.md"))).toBe(true), { timeout: 60_000 });
    await vi.waitFor(() => expect(existsSync(`${folder}.roundtable`)).toBe(false), { timeout: 60_000 });
  });
});

describe("packages before a check", () => {
  it("are installed again when a later round adds one, and only then", async () => {
    w = world({ installFirst: true, checkCommand: "node check.mjs", files: { ".gitignore": "node_modules\n", "package.json": pkg("app", ["a"]), "package-lock.json": lock("app", ["a"]), ...lib("a"), ...lib("b"), "check.mjs": `${START}await import("a"); if (!fs.existsSync("one.txt")) process.exit(0); need(fs.existsSync("two.txt"), "round 1"); await import("b"); need(fs.existsSync("three.txt"), "round 2");\n` } });
    w.answers.splice(0, 1, FAIL, FAIL, PASS);
    const t = w.task("Adds a package");
    const done = await w.run(t.id, `const n = /Round (\\d)/.exec(task)[1]; put(["", "one", "two", "three"][n] + ".txt", "x");
if (n === "2") { put("package.json", ${JSON.stringify(pkg("app", ["a", "b"]))}); put("package-lock.json", ${JSON.stringify(lock("app", ["a", "b"]))}); }`);
    expect(done).toMatchObject({ state: "review", round: 3 });
    expect(w.log(t.id).match(/Installed the packages first: npm ci\./g)).toHaveLength(2);
  });

  it("don't count as installed after an install that was cut off", async () => {
    w = world({ installFirst: true, checkCommand: "node check.mjs", files: { ".gitignore": "node_modules\n", "package.json": pkg("app", ["a"], "libs", { scripts: { preinstall: "node slow.mjs" } }), "package-lock.json": lock("app", ["a"]), ...lib("a"), "slow.mjs": `import fs from "node:fs"; if (!fs.existsSync(process.env.INIT_CWD + "/../fast")) { fs.writeFileSync(process.env.INIT_CWD + "/../installing", ""); await new Promise((r) => setTimeout(r, 60000)); }`, "check.mjs": `await import("a");\n` } });
    const t = w.task("Stopped install");
    w.seat(`put("a.txt", "a"); fs.mkdirSync("node_modules/half", { recursive: true });`);
    w.starter.start(t.id);
    const beside = path.join(w.dataDir, "worktrees", String(w.tableId));
    await vi.waitFor(() => expect(existsSync(path.join(beside, "installing"))).toBe(true), { timeout: 60_000 });
    const pressed = Date.now();
    w.starter.stop(t.id);
    expect((await w.settle(t.id)).state).toBe("failed");
    expect(Date.now() - pressed).toBeLessThan(15_000);
    expect(existsSync(path.join(w.folder(t.id), "node_modules"))).toBe(false);

    writeFileSync(path.join(beside, "fast"), "");
    expect(await w.run(t.id, `put("a.txt", "b");`)).toMatchObject({ state: "review" });
  });

  it("are installed in the subfolder the app sits in, also beside one at the top", async () => {
    w = world({ installFirst: true, checkCommand: "cd web && node check.mjs", files: { ".gitignore": "node_modules\n", "web/package.json": pkg("web", ["a"]), ...lib("a", "web/libs"), "web/check.mjs": `await import("a");\n` } });
    const t = w.task("In web");
    expect(await w.run(t.id, `put("a.txt", "a");`)).toMatchObject({ state: "review", round: 1 });
    expect(w.log(t.id)).toContain("Installed the packages first: npm install in web.");
  });

  it("are installed again when the check afterwards took out what an install made", async () => {
    const setup = `import fs from "node:fs"; fs.writeFileSync("made.mjs", "export default 1;"); fs.writeFileSync(".env", "PORT=1");`;
    w = world({ installFirst: true, checkCommand: "node check.mjs", files: { ".gitignore": "node_modules\n.env\n", "package.json": pkg("app", ["a"], "libs", { scripts: { postinstall: "node setup.mjs" } }), "package-lock.json": lock("app", ["a"]), ...lib("a"), "setup.mjs": setup, "check.mjs": `${START}await import("./made.mjs"); need(fs.existsSync(".env"), "no .env");\n` } });
    w.answers.splice(0, 1, FAIL, PASS);
    const t = w.task("Two rounds");
    const done = await w.run(t.id, `put("a.txt", task.includes("Round 2") ? "2" : "1");`);
    expect(listChecks(w.db, t.id).map((c) => c.commandPassed)).toEqual([true, true]);
    expect(done).toMatchObject({ state: "review", round: 2 });
  });

  it("never touch a folder that node_modules is a link to", async () => {
    w = world({ installFirst: true, checkCommand: "node check.mjs", files: { ".gitignore": "node_modules\n", "package.json": pkg("app", ["a"]), "package-lock.json": lock("app", ["a"]), ...lib("a"), "check.mjs": `await import("a");\n` } });
    const yours = path.join(w.repo, "node_modules");
    mkdirSync(path.join(yours, "mine"), { recursive: true });
    writeFileSync(path.join(yours, "mine", "index.js"), "mine");
    const t = w.task("Linked");
    expect(await w.run(t.id, `put("a.txt", "a"); fs.symlinkSync(${JSON.stringify(yours)}, "node_modules", "junction");`)).toMatchObject({ state: "review", round: 1 });
    expect(readdirSync(yours)).toEqual(["mine"]);
    expect(readFileSync(path.join(yours, "mine", "index.js"), "utf8")).toBe("mine");
  });

  it("use the tool and the folders the lock files name", async () => {
    w = world({ files: {
      "package.json": pkg("top"), "pnpm-lock.yaml": "lockfileVersion: '9.0'\n",
      "web/package.json": pkg("web"), "web/yarn.lock": "# yarn lockfile v1\n",
      "app/package.json": pkg("app"), "app/yarn.lock": "__metadata:\n  version: 8\n",
      "api/package.json": JSON.stringify({ name: "api", packageManager: "npm@11.0.0" }), "api/package-lock.json": "{}", "api/yarn.lock": "",
      "tools/package.json": pkg("tools"), "tests/fixtures/x/package.json": pkg("x"), "tests/fixtures/x/package-lock.json": "{}",
    } });
    const found = await installsFor(w.repo);
    expect(found.map((i) => [i.command, i.args.slice(1).filter((a) => /frozen|immutable/.test(a))])).toEqual([
      ["pnpm install", ["--frozen-lockfile"]],
      ["npm ci in api", []],
      ["yarn install in app", ["--immutable"]],
      ["yarn install in web", ["--frozen-lockfile"]],
    ]);
    // A test script says nothing about packages; a package inside a monorepo does.
    writeFileSync(path.join(w.repo, "package.json"), pkg("top", [], "libs", { scripts: { test: "node x" } }));
    expect((await installsFor(w.repo))[0]?.hash).toBe(found[0]?.hash);
    writeFileSync(path.join(w.repo, "tools", "package.json"), pkg("tools", ["a"]));
    expect((await installsFor(w.repo))[0]?.hash).not.toBe(found[0]?.hash);
  });

  it("that can't be installed cost no round and no Chair call", async () => {
    w = world({ installFirst: true, checkCommand: "node check.mjs", files: { ".gitignore": "node_modules\n", "package.json": pkg("app", [], "", GONE), "check.mjs": "" } });
    const t = w.task("One line");
    const done = await w.run(t.id, `put("a.txt", "a");`);
    expect(done).toMatchObject({ state: "needs_you", round: 1 });
    expect([runCount(t.id), w.asked.length]).toEqual([1, 0]);
    const [check] = listChecks(w.db, t.id);
    expect(check).toMatchObject({ pass: null, command: "npm install", commandPassed: false });
    expect(check?.error).toMatch(/Installing the project's packages failed.*hasn't been tested/);
    expect(check?.commandOutput).toBeTruthy();

    // Fixed outside: the same work is checked again, with no new run.
    updateTable(w.db, w.tableId, { installFirst: false });
    await w.checks.commitAndCheck(t.id);
    expect(await w.settle(t.id)).toMatchObject({ state: "review", round: 1 });
    expect(runCount(t.id)).toBe(1);
  });

  it("that the task itself broke go back to the seat", async () => {
    w = world({ installFirst: true, checkCommand: "node check.mjs", files: { ".gitignore": "node_modules\n", "package.json": pkg("app", ["a"]), ...lib("a"), "check.mjs": "" } });
    w.answers.splice(0, 1, FAIL, PASS);
    const t = w.task("Wrong package");
    const done = await w.run(t.id, `put("package.json", task.includes("Round 2") ? ${JSON.stringify(pkg("app", ["a"], "libs", { description: "x" }))} : ${JSON.stringify(pkg("app", [], "", GONE))});`);
    expect(done).toMatchObject({ state: "review", round: 2 });
  });
});

describe("a check that already fails without the task", () => {
  it("stops in Needs you after one run, and is tried on the base only once", async () => {
    w = world({ checkCommand: "node check.mjs", files: { ".gitignore": ".env\nconfig.local.json\nnode_modules\ndist/\n", "check.mjs": `${START}need(fs.existsSync("config.local.json"), "ENOENT config.local.json");\n` } });
    writeFileSync(path.join(w.repo, "config.local.json"), '{"port":4242}');
    writeFileSync(path.join(w.repo, ".env"), "WORD=opensesame");
    const [a, b] = [w.task("One"), w.task("Two")];
    expect(await w.run(a.id, `put("a.txt", "a");`)).toMatchObject({ state: "needs_you", round: 1 });
    expect(await w.run(b.id, `put("b.txt", "b");`)).toMatchObject({ state: "needs_you", round: 1 });
    expect([runCount(a.id), runCount(b.id), w.asked.length]).toEqual([1, 1, 0]);
    expect(`${w.log(a.id)}${w.log(b.id)}`.match(/Trying the check command once on main/g)).toHaveLength(1);
    const why = listChecks(w.db, b.id)[0]?.error ?? "";
    expect(why).toMatch(/also fails on main without this task's work/);
    expect(why).toContain(".env, config.local.json");
    expect(why).toContain(copyLine(path.join(w.repo, ".env"), ".env"));
    expect(why).not.toMatch(/opensesame|4242/);
    expect(existsSync(path.join(w.dataDir, "worktrees", String(w.tableId), "base"))).toBe(false);
    expect(git(w.repo, "worktree", "list").split("\n")).toHaveLength(3);
  });

  it("says nothing of the kind when the base passes: the work goes back", async () => {
    w = world({ checkCommand: "node check.mjs", files: { "check.mjs": `${START}need(!fs.existsSync("bad.txt"), "bad");\n` } });
    w.answers.splice(0, 1, FAIL, PASS);
    const t = w.task("Breaks it");
    expect(await w.run(t.id, `if (task.includes("Round 2")) fs.rmSync("bad.txt"); else put("bad.txt", "x"); put("a.txt", task);`)).toMatchObject({ state: "review", round: 2 });
  });

  it.each([["the script it runs", "node test/check.mjs", {}], ["the project itself", "npm test", { "package.json": JSON.stringify({ name: "new", scripts: { test: "node test/check.mjs" } }) }], ["the folder it runs in", "cd test && node ../check.mjs", { "check.mjs": `process.chdir("..");\nawait import("./test/check.mjs");\n` }]])("that the task adds with %s goes back to the seat", async (_n, checkCommand, more) => {
    w = world({ checkCommand });
    w.answers.splice(0, 1, FAIL, PASS);
    const t = w.task("Starts the project");
    const files = { ...more, "test/check.mjs": `${START}need(fs.existsSync("ok.txt"), "no ok.txt");\n` };
    const done = await w.run(t.id, `for (const [f, text] of Object.entries(${JSON.stringify(files)})) put(f, text); if (task.includes("Round 2")) put("ok.txt", "ok");`);
    expect(done).toMatchObject({ state: "review", round: 2 });
    expect(w.log(t.id)).not.toMatch(/without this task's work/);
  });

  it("is checked again on the latest base once that is fixed", async () => {
    w = world({ checkCommand: "node check.mjs", files: { "check.mjs": `process.exit(1);\n` } });
    const t = w.task("Later");
    expect((await w.run(t.id, `put("a.txt", "a");`)).state).toBe("needs_you");
    writeFileSync(path.join(w.repo, "check.mjs"), "");
    git(w.repo, "commit", "-qam", "fix the check");
    git(w.repo, "push", "-q", "origin", "main");
    await w.checks.commitAndCheck(t.id);
    expect(await w.settle(t.id)).toMatchObject({ state: "review", round: 1 });
    expect(runCount(t.id)).toBe(1);
  });

  it("is checked again with what you changed in the task's folder, and the pull request has that", async () => {
    w = world({ checkCommand: "node check.mjs", files: { "check.mjs": `process.exit(1);\n` } });
    const t = w.task("Fixed there");
    expect((await w.run(t.id, `put("a.txt", "a");`)).state).toBe("needs_you");
    await new Promise((r) => setTimeout(r, 50));
    writeFileSync(path.join(w.folder(t.id), "check.mjs"), "");
    mkdirSync(path.join(w.folder(t.id), "node_modules", "x"), { recursive: true });
    writeFileSync(path.join(w.folder(t.id), "node_modules", "x", "i.js"), "");
    await w.checks.commitAndCheck(t.id);
    const done = await w.settle(t.id);
    expect(done).toMatchObject({ state: "review", round: 1 });
    expect(git(w.origin, "show", `${done.branch}:check.mjs`)).toBe("");
    expect(git(w.origin, "ls-tree", "-r", "--name-only", done.branch ?? "").split("\n")).toEqual(["README.md", "a.txt", "check.mjs"]);
    expect(w.log(t.id)).toMatch(/Committed what you changed in the task's folder \([0-9a-f]+\): check\.mjs\./);
  });

  it("puts back what a check command took out of your stash", async () => {
    const check = `${START}import { execFileSync } from "node:child_process"; execFileSync("git", ["stash", "pop"]);\n`;
    w = world({ checkCommand: "node check.mjs", files: { "check.mjs": check } });
    writeFileSync(path.join(w.repo, "README.md"), "half done\n");
    writeFileSync(path.join(w.repo, "new.txt"), "yours\n");
    git(w.repo, "stash", "push", "-q", "-u", "-m", "half done");
    const t = w.task("Work");
    expect((await w.run(t.id, `put("a.txt", "a");`)).state).toBe("review");
    expect(git(w.folder(t.id), "status", "--porcelain")).toBe("");
    expect(w.log(t.id)).toContain('The check command took "On main: half done" out of the project\'s git stash. Roundtable put it back.');
    git(w.repo, "stash", "pop", "-q");
    expect([readFileSync(path.join(w.repo, "README.md"), "utf8"), readFileSync(path.join(w.repo, "new.txt"), "utf8")]).toEqual(["half done\n", "yours\n"]);
  });

  it("takes a secret file that the check command copied in out again", async () => {
    w = world({ files: { ".gitignore": ".env\n", "check.mjs": `${START}need(fs.readFileSync(".env", "utf8").includes("WORD"), "no .env");\n` } });
    writeFileSync(path.join(w.repo, ".env"), "WORD=opensesame");
    updateTable(w.db, w.tableId, { checkCommand: `${copyLine(path.join(w.repo, ".env"), ".env")} && node check.mjs` });
    const t = w.task("Copies");
    expect(await w.run(t.id, `put("a.txt", "a");`)).toMatchObject({ state: "review", round: 1 });
    expect(existsSync(path.join(w.folder(t.id), ".env"))).toBe(false);
  });
});

describe("checks of one project", () => {
  /** Fails when another check has the same "port", and keeps it until the test says go. */
  const PORT = `${START}const port = path.join(import.meta.dirname, "..", "port"); need(!fs.existsSync(port), "address already in use"); fs.writeFileSync(port, ""); while (!fs.existsSync(port + "-go")) await new Promise((r) => setTimeout(r, 20)); fs.rmSync(port);\n`;

  it("run one after the other, and Stop works while one waits", async () => {
    w = world({ checkCommand: "node check.mjs", files: { "check.mjs": PORT } });
    const tasks = ["One", "Two", "Three"].map((n) => w.task(n));
    w.seat(`put("a" + process.pid + ".txt", "a");`);
    for (const t of tasks) w.starter.start(t.id);
    const third = tasks[2]?.id ?? 0;
    // Whichever waits is stopped at once.
    let stopped = 0;
    await vi.waitFor(() => {
      stopped = tasks.map((t) => t.id).find((id) => /This one starts after it/.test(w.log(id))) ?? 0;
      expect(stopped).toBeGreaterThan(0);
    }, { timeout: 60_000, interval: 10 });
    w.starter.stop(stopped);
    await vi.waitFor(() => expect(w.get(stopped).state).toBe("failed"), { timeout: 60_000 });
    writeFileSync(path.join(path.dirname(w.folder(stopped)), "port-go"), "");
    for (const t of tasks) if (t.id !== stopped) expect(await w.settle(t.id)).toMatchObject({ state: "review", round: 1 });
    expect(third).toBeGreaterThan(0);
  });
});

describe("a project with no check command", () => {
  it("is offered its own test script, the way this computer runs it", async () => {
    const test = { scripts: { test: "node check.mjs" } };
    w = world({ files: { "package.json": pkg("app", [], "", { scripts: { test: 'echo "Error: no test specified" && exit 1' } }), "web/package.json": pkg("web", [], "", test), "web/package-lock.json": "{}" } });
    expect(await suggestCheckCommand(w.repo, true)).toBe("cd web && npm.cmd test");
    writeFileSync(path.join(w.repo, "package.json"), pkg("app", [], "", { scripts: { test: "vitest", check: "tsc && vitest" }, packageManager: "pnpm@10.0.0" }));
    expect(await suggestCheckCommand(w.repo, true)).toBe("pnpm.cmd run check");
    expect(await suggestCheckCommand(w.repo, false)).toBe("pnpm run check");
    writeFileSync(path.join(w.repo, "package.json"), pkg("app"));
    writeFileSync(path.join(w.repo, "web", "package.json"), pkg("web"));
    expect(await suggestCheckCommand(w.repo)).toBeNull();
  });
});
