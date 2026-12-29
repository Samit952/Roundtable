// What the Chair is shown of a branch, from real git with the settings people have.
import { mkdtempSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { git, makeRepo } from "../world.kit.js";
import { branchDiff, trimDiff } from "./github.js";

vi.setConfig({ testTimeout: 60_000 });

let root = "";
let repo = "";
beforeEach(() => {
  root = mkdtempSync(path.join(os.tmpdir(), "rt diff "));
  repo = makeRepo(root, { "old/.env": "OLD=made-up-old-value\n", "docs/a b/plan.md": "one\n" }).repo;
  git(repo, "checkout", "-q", "-b", "rt/1-x");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function commit(files: Record<string, string>) {
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(repo, f)), { recursive: true });
    writeFileSync(path.join(repo, f), text);
  }
  git(repo, "add", "-A", "-f");
  git(repo, "commit", "-q", "-m", "work");
}

describe("the branch's changes for the Chair", () => {
  for (const [name, value] of [["diff.noprefix", "true"], ["diff.mnemonicPrefix", "true"], ["core.quotePath", "true"], ["diff.srcPrefix", "x/"]] as const) {
    it(`leaves secret files out and names every file with ${name}=${value}`, async () => {
      git(repo, "config", name, value);
      renameSync(path.join(repo, "old/.env"), path.join(repo, "settings.txt"));
      commit({ ".env": "A=made-up-value-1\n", "café/.env": "B=made-up-value-2\n", "docs/a b/plan.md": "two\n", "café/menu.md": "soup\n" });
      const patch = (await branchDiff(repo, "main"))?.patch ?? "";
      expect(patch).not.toContain("made-up");
      expect(patch).toContain("[.env: a secret file, left out]");
      expect(patch).toContain("[café/.env: a secret file, left out]");
      expect(patch).toContain("+two");
      expect(patch).toContain("+soup");
    });
  }

  it("shows all of a long change when there is room, cuts the biggest files when there isn't, and puts generated files last", () => {
    const file = (name: string, size: number) => `diff --git a/${name} b/${name}\n+${"x".repeat(size)}\n`;
    expect(trimDiff(file("a.ts", 900), 100, 1000)).toMatchObject({ cut: [], truncated: false });
    const out = trimDiff([file("dist/app.js", 900), file("package-lock.json", 900), file("src/a.ts", 300), file("src/pay.ts", 80), file("src/z.ts", 900)].join(""), 100, 1000);
    expect(out.cut).toEqual(["src/z.ts", "dist/app.js", "package-lock.json"]);
    expect(out.patch.indexOf("src/pay.ts")).toBeLessThan(out.patch.indexOf("dist/app.js"));
    expect(out.patch.length).toBeLessThan(1300);
    const many = trimDiff(Array.from({ length: 6 }, (_, i) => file(`f${i}.ts`, 500)).join(""), 100, 300);
    expect(many.cut).toHaveLength(6);
    expect(many.patch).toContain("[... 3 more file(s) cut: f3.ts, f4.ts, f5.ts ...]");
  });

  it("reads a change of several megabytes to its end, and says when git can't answer", async () => {
    commit({ "dist/bundle.js": "x".repeat(100).concat("\n").repeat(20_000), "src/pay.js": "pay()\n" });
    const diff = await branchDiff(repo, "main");
    expect(diff?.patch).toContain("+pay()");
    expect(diff?.cut).toEqual(["dist/bundle.js"]);
    expect(await branchDiff(path.join(root, "gone"), "main")).toBeNull();
  });

  it("reads names in quotes and with spaces, and leaves out a file whose name it can't read", () => {
    const { patch } = trimDiff(['diff --git "a/a\\tb/.env" "b/a\\tb/.env"\n+one\n', "diff --git a/x b/y.md b/x b/y.md\n+two\n", "diff --git x/.env y/.env\n+three\n"].join(""));
    expect(patch).not.toMatch(/one|three/);
    expect(patch).toContain("+two");
  });
});
