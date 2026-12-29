import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { git as run, world } from "../world.kit.js";
import { git, sayWhy } from "./repo.js";

vi.setConfig({ testTimeout: 60_000 });

let w: ReturnType<typeof world> | null = null;
let bin = "";
afterEach(() => {
  vi.unstubAllEnvs();
  w?.close();
  w = null;
  if (bin) rmSync(bin, { recursive: true, force: true });
  bin = "";
});

/** An ssh that waits for an answer unless it is told not to ask, like the real one with a passphrase on its key. */
function fakeSsh(): string {
  bin = mkdtempSync(path.join(tmpdir(), "rt ssh "));
  mkdirSync(path.join(bin, "bin"));
  writeFileSync(path.join(bin, "bin", "ssh"), `#!/bin/sh\necho "$@" >> "$(dirname "$0")/../calls"\ncase "$*" in *BatchMode=yes*) echo "git@github.com: Permission denied (publickey)." >&2; exit 255;; esac\nexec sleep 3\n`);
  chmodSync(path.join(bin, "bin", "ssh"), 0o755);
  vi.stubEnv("PATH", `${path.join(bin, "bin")}${path.delimiter}${process.env.PATH ?? ""}`);
  for (const name of ["GIT_SSH", "GIT_SSH_COMMAND", "SSH_ASKPASS"]) vi.stubEnv(name, undefined);
  return path.join(bin, "calls");
}

// The stand-in is a shell script.
describe.skipIf(process.platform === "win32")("a project behind ssh", () => {
  it("says at once why git can't go on, and the task's log has it", async () => {
    w = world();
    fakeSsh();
    run(w.repo, "remote", "set-url", "origin", "git@github.com:me/demo.git");
    const started = Date.now();
    const t = w.task("Footer");
    await w.run(t.id, `put("a.js", "1");`);
    expect(w.log(t.id)).toMatch(/Couldn't fetch from origin \(git@github\.com: Permission denied \(publickey\)\. Run git fetch in the project's folder in a terminal/);
    expect(w.log(t.id)).toMatch(/Couldn't push .*Permission denied \(publickey\)/);
    expect(Date.now() - started).toBeLessThan(20_000);
  });

  it("leaves your own ssh settings, and a program that shows the question, alone", async () => {
    w = world();
    const calls = fakeSsh();
    run(w.repo, "remote", "set-url", "origin", "git@github.com:me/demo.git");
    const fetch = () => git(["fetch", "origin", "main"], { cwd: w?.repo ?? "", timeoutMs: 500 });
    run(w.repo, "config", "core.sshCommand", "ssh -i my-key");
    await fetch();
    run(w.repo, "config", "--unset", "core.sshCommand");
    vi.stubEnv("SSH_ASKPASS", "/usr/bin/ask");
    await fetch();
    expect(readFileSync(calls, "utf8")).toContain("-i my-key");
    expect(readFileSync(calls, "utf8")).not.toContain("BatchMode");
  });
});

it("names a possible sign-in when git waits too long", () => {
  const r = sayWhy({ code: null, stdout: "", stderr: "", timedOut: true });
  expect(r.error).toContain("Git may be waiting for a sign-in");
});
