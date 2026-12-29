// CONTEXT.md (A9): who else is working, on which files, and the latest notes. Real git, paths with spaces.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { TableInfo } from "../../shared/types.js";
import { openDb } from "../db/index.js";
import { addNote, createRun, setRunWorktree, setTaskWorktree } from "../db/runs.js";
import { createTable } from "../db/tables.js";
import { createTask } from "../db/tasks.js";
import { parsePorcelainZ } from "../git/worktrees.js";
import { buildContext, namesOneOf, touchedFiles } from "./context.js";
import { contextMarkdown, extractWaitingOnFiles } from "./task-files.js";

function git(cwd: string, ...args: string[]): string {
  const r = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
}

const root = mkdtempSync(path.join(tmpdir(), "rt context "));
const repo = path.join(root, "My Site");
const db = openDb(":memory:");
let tableId = 0;

beforeAll(() => {
  spawnSync("git", ["init", "-q", "-b", "main", repo]);
  git(repo, "config", "user.name", "Test");
  git(repo, "config", "user.email", "test@example.com");
  git(repo, "config", "core.autocrlf", "false");
  writeFileSync(path.join(repo, "README.md"), "# Site\n");
  writeFileSync(path.join(repo, "index.html"), "<p>hi</p>\n");
  git(repo, "add", ".");
  git(repo, "commit", "-q", "-m", "init");
  tableId = createTable(db, { root: repo, githubRepo: null, baseBranch: "main" }, "My Site").table.id;
});

afterAll(() => {
  db.close();
  rmSync(root, { recursive: true, force: true });
});

describe("parsePorcelainZ", () => {
  it("reads changed, new and renamed paths", () => {
    expect(parsePorcelainZ(" M README.md\0?? new file.txt\0R  b.md\0a.md\0A  src/x.ts\0")).toEqual(["README.md", "new file.txt", "b.md", "src/x.ts"]);
    expect(parsePorcelainZ("")).toEqual([]);
  });
});

describe("contextMarkdown", () => {
  it("names the files each busy seat is changing", () => {
    const table = { name: "Site", chairSeat: "claude", seats: [{ seat: "claude", role: "Code", enabled: true }] } as TableInfo;
    const md = contextMarkdown({
      table,
      taskId: 1,
      notes: [],
      busy: [
        { id: 2, title: "Footer", seat: "claude", branch: "rt/2-footer", files: ["a.ts", "b.ts"], moreFiles: 3 },
        { id: 3, title: "Reel", seat: "agy", branch: "rt/3-reel", files: [] },
        { id: 4, title: "Captions", seat: "agy", branch: "rt/4-captions" },
        { id: 5, title: "Voice", seat: "codex", branch: "rt/5-voice", files: ["core.py"], waitingToMerge: true },
      ],
    });
    expect(md).toContain("Codex CLI: task 5, \"Voice\" on `rt/5-voice` (finished; its pull request isn't merged yet");
    expect(md).toContain("  Changing: `a.ts`, `b.ts`, and 3 more");
    expect(md).toContain("  Not changing any files yet.");
    expect(md).toContain('Antigravity CLI: task 4, "Captions" on `rt/4-captions`\n- Codex');
    expect(md).toContain("The files above are taken: don't edit them");
  });
});

describe("extractWaitingOnFiles", () => {
  it("reads one file per line from the block, in any common form", () => {
    const text = ["Done.", "", "## Waiting on files", "- `assistant/core.py`: call speak() after respond()", "- assistant\\ears.py - add a hook", "* README.md: a line", "", "## For the team", "- not-a-file: x"].join("\n");
    expect(extractWaitingOnFiles(text)).toEqual([
      { path: "assistant/core.py", need: "call speak() after respond()" },
      { path: "assistant/ears.py", need: "add a hook" },
      { path: "README.md", need: "a line" },
    ]);
    expect(extractWaitingOnFiles("## For the team\n- a: b")).toEqual([]);
  });
});

describe("namesOneOf", () => {
  it("finds a file whatever its capitals, and a folder by what is in it", () => {
    const files = ["src/App.tsx", "src/user-menu/index.ts"];
    expect(namesOneOf("src/app.tsx", files)).toBe(true);
    expect(namesOneOf("src/user-menu", files)).toBe(true);
    expect(namesOneOf("src/user", files)).toBe(false);
    expect(namesOneOf("App.tsx", files)).toBe(false);
  });
});

describe("touchedFiles and buildContext", () => {
  it("lists what another seat's worktree changed, committed or not, without .roundtable", async () => {
    const wt = path.join(root, "work tree 2");
    git(repo, "worktree", "add", "-q", "-b", "rt/2-footer", wt, "main");
    const base = git(wt, "rev-parse", "HEAD");
    writeFileSync(path.join(wt, "index.html"), "<p>footer</p>\n");
    git(wt, "commit", "-q", "-am", "footer");
    writeFileSync(path.join(wt, "README.md"), "# Site\nmore\n");
    mkdirSync(path.join(wt, "css"));
    writeFileSync(path.join(wt, "css", "new style.css"), "a{}\n");
    mkdirSync(path.join(wt, ".roundtable"));
    writeFileSync(path.join(wt, ".roundtable", "TASK.md"), "x");
    // .roundtable/ is ignored in real worktrees; here it isn't, and is still left out.
    expect(await touchedFiles(wt, base)).toEqual(["README.md", "css/new style.css", "index.html"]);

    // A Claude Code task in Working with that worktree, and the task asking for context.
    const busy = createTask(db, { tableId, title: "Footer", details: "", seat: "claude", acceptance: [], dependsOn: [] });
    db.prepare("UPDATE tasks SET state = 'working' WHERE id = ?").run(busy.id);
    setTaskWorktree(db, busy.id, wt, "rt/2-footer");
    const run = createRun(db, { taskId: busy.id, seat: "claude", round: 1 });
    setRunWorktree(db, run.id, { path: wt, branch: "rt/2-footer", baseSha: base });
    // Another seat in Working on its own branch: its files are listed too.
    const chat = createTask(db, { tableId, title: "Captions", details: "", seat: "agy", acceptance: [], dependsOn: [] });
    db.prepare("UPDATE tasks SET state = 'working' WHERE id = ?").run(chat.id);
    setTaskWorktree(db, chat.id, wt, "rt/9-captions");
    addNote(db, { tableId, taskId: busy.id, seat: "claude", text: "Moved the footer into index.html." });

    addNote(db, { tableId, taskId: null, seat: null, text: "Never change anything in legacy/." });
    for (let i = 1; i <= 12; i++) addNote(db, { tableId, taskId: null, seat: "codex", text: `Run ${i}.` });

    const me = createTask(db, { tableId, title: "Reel", details: "", seat: "agy", acceptance: [], dependsOn: [] });
    const md = await buildContext(db, tableId, me.id);
    expect(md).toContain(`Claude Code: task ${busy.id}, "Footer" on \`rt/2-footer\`\n  Changing: \`README.md\`, \`css/new style.css\`, \`index.html\``);
    expect(md).toContain(`Antigravity CLI: task ${chat.id}, "Captions" on \`rt/9-captions\`\n  Changing:`);
    // The user's notes come first and stay; of the seats' notes only the newest are there.
    expect(md).toMatch(/## Notes from the user\n[^\n]*\n- [^\n]*:\n {2}Never change anything in legacy\/\.\n\n## Latest team notes\n- Codex CLI/);
    expect(md).toContain("Run 12.");
    expect(md).not.toContain("Moved the footer into index.html.");
    expect(md).not.toContain('"Reel"');
  });

  it("names every file of a task that changes many, so none of them looks free", async () => {
    const wt = path.join(root, "many files");
    git(repo, "worktree", "add", "-q", "-b", "rt/20-many", wt, "main");
    for (let i = 1; i <= 40; i++) writeFileSync(path.join(wt, `page-${i}.html`), "x");
    const busy = createTask(db, { tableId, title: "Many", details: "", seat: "claude", acceptance: [], dependsOn: [] });
    db.prepare("UPDATE tasks SET state = 'working' WHERE id = ?").run(busy.id);
    setTaskWorktree(db, busy.id, wt, "rt/20-many");
    const me = createTask(db, { tableId, title: "Other", details: "", seat: "agy", acceptance: [], dependsOn: [] });
    const md = await buildContext(db, tableId, me.id);
    for (let i = 1; i <= 40; i++) expect(md).toContain(`\`page-${i}.html\``);
    expect(md).not.toMatch(/and \d+ more/);
  });
});
