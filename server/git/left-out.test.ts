import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { world } from "../world.kit.js";
import { ignoredFiles } from "./left-out.js";

vi.setConfig({ testTimeout: 60_000 });

let w: ReturnType<typeof world> | null = null;
afterEach(() => (w?.close(), (w = null)));

describe("files that .gitignore skips", () => {
  it("are named in the log, to the Chair and to the seat, and kept when the worktree goes", async () => {
    w = world({ files: { ".gitignore": "lib/\nnode_modules/\n*.log\n.env\n", "check.mjs": 'import fs from "node:fs"; fs.mkdirSync("lib", { recursive: true }); fs.writeFileSync("lib/made-by-check.txt", "x"); fs.readFileSync("src/lib/util.js");' }, checkCommand: "node check.mjs" });
    w.answers.unshift({ pass: false, problems: ["util.js is missing"], feedback_for_seat: "Move it." });
    const t = w.task("Add a helper");
    const done = await w.run(t.id, `put("src/lib/util.js", "1"); put("src/app.js", "2"); put("node_modules/x/y.js", "3"); put("out.log", "4"); put(".env", "5"); put("task" + (task.includes("Round 1") ? 1 : 2) + ".md", task);`);
    expect(done).toMatchObject({ state: "review", round: 2 });
    expect(w.log(t.id)).toMatch(/Not in the commit, because \.gitignore skips it: src\/lib\/util\.js\. If/);
    expect(w.log(t.id)).not.toMatch(/made-by-check/);
    for (const input of w.asked) expect(input).toMatch(/won't be in the pull request[\s\S]*- src\/lib\/util\.js\nIf the changes need/);
    const folder = w.folder(t.id);
    expect(readFileSync(path.join(folder, "task2.md"), "utf8")).toMatch(/aren't in the pull request[\s\S]*- src\/lib\/util\.js/);

    w.prs[0]!.state = "closed";
    w.prs[0]!.merged = true;
    await w.checks.tick();
    expect(w.get(t.id).state).toBe("done");
    expect(existsSync(folder)).toBe(false);
    expect(readFileSync(path.join(w.dataDir, "kept", String(w.tableId), `task-${t.id}`, "src", "lib", "util.js"), "utf8")).toBe("1");
    expect(w.log(t.id)).toMatch(/The pull request doesn't have src\/lib\/util\.js[\s\S]*Kept a copy in /);
  });

  it("leaves out what tools make", async () => {
    w = world({ files: { ".gitignore": "build/\ndist/\n.next/\n*.pyc\n.env\n" } });
    for (const f of ["build/a.js", "src/build/ü b.js", "dist/a.js", ".next/x", "m.pyc", ".env", "build/env/pyvenv.cfg", "build/env/lib/z.py"]) {
      mkdirSync(path.dirname(path.join(w.repo, f)), { recursive: true });
      writeFileSync(path.join(w.repo, f), "x");
    }
    expect(await ignoredFiles(w.repo)).toEqual(["build/a.js", "src/build/ü b.js"]);
  });
});
