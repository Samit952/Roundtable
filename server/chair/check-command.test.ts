// Long output of the check command and of an install: the end counts, and the line above says how much is missing.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { git } from "../world.kit.js";
import { MAX_CHECK_OUTPUT, runShell } from "./check-command.js";
import { installPackages } from "./install.js";

vi.setConfig({ testTimeout: 60_000 });

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "rt output "));
  git(dir, "init", "-q");
});
afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

const NOISY = 'const line = "npm warn deprecated something\\n"; process.stderr.write(line.repeat(20000), () => { process.stderr.write("THE REASON\\n", () => process.exit(1)); });\n';

describe("long output", () => {
  it("says how much of the check command's output was cut", async () => {
    writeFileSync(path.join(dir, "noisy.cjs"), NOISY);
    const r = await runShell("node noisy.cjs", dir, { timeoutMs: 30_000 });
    const written = 20_000 * 30 + 11;
    const cut = Number(/^\[\.\.\. (\d+) characters cut \.\.\.\]\n/.exec(r.output)?.[1]);
    // The line end at the very end is trimmed.
    expect(cut).toBe(written - 1 - MAX_CHECK_OUTPUT);
    expect(r.output).toMatch(/THE REASON$/);
  });

  it("of an install that failed holds the reason", async () => {
    writeFileSync(path.join(dir, "noisy.cjs"), NOISY);
    writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "app", version: "1.0.0", scripts: { preinstall: "node noisy.cjs" } }));
    git(dir, "add", "-A");
    const r = await installPackages(dir, { timeoutMs: 50_000 });
    expect(r.failed?.command).toBe("npm install");
    expect(r.failed?.output).toContain("THE REASON");
    expect(r.failed?.output).toMatch(/^\[\.\.\. \d{6} characters cut \.\.\.\]/);
  });
});
