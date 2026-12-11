import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { TaskInfo } from "../../shared/types.js";
import { MAX_FILES, MAX_FILE_BYTES, buildHandoffPrompt, matchFiles, pathWords, taskFiles } from "./handoff.js";
import { openInAntigravity, quietStep } from "./agyApp.js";

describe("path words", () => {
  it("finds file-looking words and drops punctuation, quotes and backslashes", () => {
    expect(pathWords('Edit `src/app.ts`, then README.md. Also "web\\index.css" and docs/ (see notes.txt).')).toEqual([
      "src/app.ts",
      "README.md",
      "web/index.css",
      "docs/",
      "notes.txt",
    ]);
  });

  it("ignores plain words and version numbers' trailing dots", () => {
    expect(pathWords("Write three caption ideas, please.")).toEqual([]);
  });
});

describe("matching tracked files", () => {
  const tracked = ["README.md", "src/app.ts", "src/lib/util.ts", "docs/README.md", ".env"];
  it("matches exact paths ignoring case, and a bare name only when it is unique", () => {
    expect(matchFiles(["SRC/App.ts", "util.ts"], tracked)).toEqual(["src/app.ts", "src/lib/util.ts"]);
    expect(matchFiles(["README.md"], tracked)).toEqual(["README.md"]); // an exact path wins over the other README
    expect(matchFiles(["README.md"], ["docs/README.md", "web/README.md"])).toEqual([]); // two files have that name
    expect(matchFiles(["docs/README.md"], tracked)).toEqual(["docs/README.md"]);
  });

  it("never matches a path that git doesn't track: traversal, absolute paths, unknown files", () => {
    expect(matchFiles(["../secret.txt", "C:/Windows/win.ini", "/etc/passwd", "nope.md"], tracked)).toEqual([]);
  });
});

describe("reading the task's files", () => {
  const root = mkdtempSync(path.join(tmpdir(), "rt handoff files "));
  const task = (details: string): Pick<TaskInfo, "title" | "details" | "acceptance"> => ({ title: "t", details, acceptance: [] });

  beforeAll(() => {
    const run = (...a: string[]) => spawnSync("git", a, { cwd: root, encoding: "utf8" });
    run("init", "-q", "-b", "main");
    run("config", "user.email", "t@example.com");
    run("config", "user.name", "T");
    writeFileSync(path.join(root, "a.md"), "alpha\n");
    writeFileSync(path.join(root, ".env"), "TOKEN=abcdefghijklmnopqrstuvwxyz\n");
    writeFileSync(path.join(root, "prod.env"), "X=1\n");
    writeFileSync(path.join(root, "key.pem"), "-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----\n");
    writeFileSync(path.join(root, "img.png"), Buffer.from([0x89, 0x50, 0, 0x47]));
    writeFileSync(path.join(root, "big.txt"), "x".repeat(MAX_FILE_BYTES + 500));
    writeFileSync(path.join(root, "config.ts"), 'export const apiKey = "sk-ant-abcdefghijklmnop1234";\n');
    for (let i = 0; i < MAX_FILES + 3; i++) writeFileSync(path.join(root, `f${i}.txt`), `file ${i}\n`);
    mkdirSync(path.join(root, "sub"));
    writeFileSync(path.join(root, "sub", "b.md"), "bravo\n");
    run("add", "-f", ".");
    run("commit", "-q", "-m", "init");
    try {
      symlinkSync(path.join(root, "a.md"), path.join(root, "link.md"));
    } catch {
      // symlinks may need extra rights on Windows; the test below copes with that
    }
  });
  afterAll(() => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));

  it("reads named files, but never .env files, keys or binaries", async () => {
    const files = await taskFiles(root, task("Use a.md, .env, prod.env, key.pem, img.png and sub/b.md"));
    expect(files.map((f) => f.path)).toEqual(["a.md", "sub/b.md"]);
    expect(files[0]?.content).toBe("alpha\n");
  });

  it("cuts long files, hides secrets inside files, and stops at the file limit", async () => {
    const [big] = await taskFiles(root, task("Look at big.txt"));
    expect(big?.truncated).toBe(true);
    expect(big?.content.length).toBeLessThanOrEqual(MAX_FILE_BYTES);
    const [cfg] = await taskFiles(root, task("Look at config.ts"));
    expect(cfg?.content).not.toContain("sk-ant-abcdefghijklmnop1234");
    expect(cfg?.content).toContain("[hidden]");
    const many = await taskFiles(root, task(Array.from({ length: MAX_FILES + 3 }, (_, i) => `f${i}.txt`).join(" ")));
    expect(many).toHaveLength(MAX_FILES);
  });

  it("finds nothing outside the project, whatever the task says", async () => {
    expect(await taskFiles(root, task("Read ../../Windows/win.ini and C:/Windows/win.ini and /etc/hosts"))).toEqual([]);
  });
});

describe("the prompt", () => {
  const task: TaskInfo = {
    id: 7, tableId: 1, title: "Write captions", details: "Three ideas. token=abcdefghijklmnop12345", seat: "gemini-app", whyThisSeat: null,
    state: "working", acceptance: ["Under 100 characters"], dependsOn: [], round: 1, branch: null, prUrl: null, chairFills: false,
    queued: false, planId: null, checker: null, runId: null, running: false, createdAt: "", updatedAt: "",
  };

  it("holds the task, the done-when list, the context and the files, with secrets hidden and fences that hold", () => {
    const prompt = buildHandoffPrompt({
      seat: "gemini-app",
      task,
      context: "# Context: Demo\n\n- Claude Code: code",
      files: [{ path: "a.md", content: "```js\nx\n```\n", truncated: false }],
      projectName: "Demo",
    });
    expect(prompt).toContain("Gemini app");
    expect(prompt).toContain("# Task 7: Write captions");
    expect(prompt).toContain("- Under 100 characters");
    expect(prompt).toContain("# Context: Demo");
    expect(prompt).toContain("### a.md");
    expect(prompt).toContain("````\n```js\nx\n```\n````");
    expect(prompt).toContain("## For the team");
    expect(prompt).not.toContain("abcdefghijklmnop12345");
  });
});

describe("the Antigravity app launcher", () => {
  it("falls back to the folder path when the app isn't installed", async () => {
    const r = await openInAntigravity("C:/x y/task-1", { find: () => null });
    expect(r).toMatchObject({ opened: false, path: "C:/x y/task-1", message: expect.stringContaining("Open Folder") });
  });

  it("starts the app with the folder as the only argument", async () => {
    const seen: { file: string; args: string[] }[] = [];
    const r = await openInAntigravity("C:/x y/task-1", {
      find: () => "C:/apps/Antigravity.exe",
      launch: (file, args) => {
        seen.push({ file, args });
        return fakeChild("spawn");
      },
    });
    expect(r.opened).toBe(true);
    expect(seen).toEqual([{ file: "C:/apps/Antigravity.exe", args: ["C:/x y/task-1"] }]);
  });

  it("falls back when the app won't start", async () => {
    const r = await openInAntigravity("C:/x", { find: () => "C:/apps/Antigravity.exe", launch: () => fakeChild("error") });
    expect(r).toMatchObject({ opened: false, path: "C:/x", message: expect.stringContaining("wouldn't start") });
  });
});

function fakeChild(event: "spawn" | "error") {
  const listeners = new Map<string, (arg?: Error) => void>();
  const child = {
    once: (name: string, fn: (arg?: Error) => void) => {
      listeners.set(name, fn);
      if (name === event) queueMicrotask(() => fn(event === "error" ? new Error("boom") : undefined));
      return child;
    },
  };
  return child as never;
}

describe("the quiet rule", () => {
  const Q = 300_000;
  it("starts a clock at the first look, restarts it when HEAD moves, and finishes when it holds", () => {
    const a = quietStep(undefined, "h1", 1000, Q);
    expect(a).toEqual({ next: { head: "h1", since: 1000 }, done: false });
    expect(quietStep(a.next, "h1", 1000 + Q - 1, Q).done).toBe(false);
    expect(quietStep(a.next, "h1", 1000 + Q, Q).done).toBe(true);
    const b = quietStep(a.next, "h2", 5000, Q);
    expect(b).toEqual({ next: { head: "h2", since: 5000 }, done: false });
  });
});
