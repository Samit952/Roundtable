import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { RunResult } from "../system/which.js";
import { findClaude } from "./claude.js";
import { usualPlaces } from "./usual.js";
import { FIX, detectAll, parseAgySignedIn, parseClaudeLoggedIn, parseVersion, type Probe } from "./detect.js";

type FakeProgram = { path: string; run: (args: readonly string[]) => Partial<RunResult> };

function fakeProbe(programs: Record<string, FakeProgram>, files: string[] = []): Probe {
  return {
    env: { LOCALAPPDATA: "C:\\Users\\me\\AppData\\Local" },
    which: (name) => programs[name]?.path ?? null,
    firstExisting: (cands) => cands.find((c) => c !== undefined && files.includes(c)) ?? null,
    run: async (file, args) => {
      const prog = Object.values(programs).find((p) => p.path === file);
      if (!prog) return { code: null, stdout: "", stderr: "", timedOut: false, error: "ENOENT" };
      return { code: 0, stdout: "", stderr: "", timedOut: false, ...prog.run(args) };
    },
  };
}

const git: FakeProgram = { path: "C:\\Git\\git.exe", run: () => ({ stdout: "git version 2.47.1.windows.1\n" }) };

describe("parsers", () => {
  it("parses versions", () => {
    expect(parseVersion("git version 2.47.1.windows.1")).toBe("2.47.1");
    expect(parseVersion("2.1.341 (Claude Code)")).toBe("2.1.341");
    expect(parseVersion("gh version 2.63.0 (2024-11-27)\nhttps://...")).toBe("2.63.0");
    expect(parseVersion("nothing")).toBeUndefined();
  });

  it("keeps only loggedIn from claude auth status", () => {
    expect(parseClaudeLoggedIn('{"loggedIn":true,"email":"x@y.z"}')).toBe(true);
    expect(parseClaudeLoggedIn('{"loggedIn":false}')).toBe(false);
    expect(parseClaudeLoggedIn("Logged in as someone")).toBe("unknown");
  });
});

describe("detectAll", () => {
  it("everything missing: red rows with fixes", async () => {
    const checks = await detectAll(fakeProbe({}));
    const byId = Object.fromEntries(checks.map((c) => [c.id, c]));
    expect(byId.git).toMatchObject({ status: "missing", fix: FIX.git });
    expect(byId.gh).toMatchObject({ status: "missing", fix: FIX.ghMissing, optional: true });
    expect(byId.claude).toMatchObject({ status: "missing", fix: FIX.claudeMissing });
    expect(byId.agy).toMatchObject({ status: "missing", fix: FIX.agyMissing, optional: true });
    expect(byId.codex).toMatchObject({ status: "missing", fix: FIX.codexMissing, fixIsCommand: true, optional: false });
  });

  it("everything installed and signed in", async () => {
    const app = "C:\\Users\\me\\AppData\\Local\\Programs\\antigravity\\Antigravity.exe";
    const checks = await detectAll(
      fakeProbe(
        {
          git,
          gh: { path: "C:\\gh\\gh.exe", run: (a) => (a[0] === "auth" ? { code: 0 } : { stdout: "gh version 2.63.0" }) },
          claude: {
            path: "C:\\c\\claude.exe",
            run: (a) => (a[0] === "auth" ? { stdout: '{"loggedIn":true}' } : { stdout: "2.1.341 (Claude Code)" }),
          },
          agy: {
            path: "C:\\agy\\agy.exe",
            run: (a) => (a[0] === "usage" ? { stdout: '{"status":"SUCCESS","response":"..."}' } : { stdout: "1.5.27" }),
          },
          codex: { path: "C:\\npm\\codex.cmd", run: (a) => (a[0] === "login" ? { code: 0 } : { stdout: "codex-cli 0.98.0" }) },
        },
        [app],
      ),
    );
    const byId = Object.fromEntries(checks.map((c) => [c.id, c]));
    expect(byId.git).toMatchObject({ status: "ok", version: "2.47.1" });
    expect(byId.gh).toMatchObject({ status: "ok", version: "2.63.0" });
    expect(byId.claude).toMatchObject({ status: "ok", version: "2.1.341" });
    expect(byId.claude?.fix).toBeUndefined();
    expect(byId.agy).toMatchObject({ status: "ok", version: "1.5.27" });
    expect(byId.agy?.fix).toBeUndefined();
    expect(byId.codex).toMatchObject({ status: "ok", version: "0.98.0" });
  });

  it("git that is there but doesn't answer isn't called missing", async () => {
    const slow: FakeProgram = { path: git.path, run: () => ({ code: null, timedOut: true }) };
    const row = (await detectAll(fakeProbe({ git: slow }))).find((c) => c.id === "git");
    expect(row).toEqual({ id: "git", label: "Git", optional: false, status: "unknown", detail: "Found, but it didn't answer. Check again" });
  });

  it("git without a name and email needs one more step", async () => {
    const nameless: FakeProgram = { path: git.path, run: (a) => (a[0] === "var" ? { code: 128, stderr: "*** Please tell me who you are." } : git.run(a)) };
    const row = (await detectAll(fakeProbe({ git: nameless }))).find((c) => c.id === "git");
    expect(row).toMatchObject({ status: "setup", version: "2.47.1", fix: expect.stringMatching(/user\.name "Your Name".*user\.email/) });
    // Two commands with your own words in them: nothing to copy as it is.
    expect(row?.fixIsCommand).toBeUndefined();
  });

  it("signed out of gh and claude", async () => {
    const checks = await detectAll(
      fakeProbe({
        git,
        gh: { path: "C:\\gh\\gh.exe", run: (a) => (a[0] === "auth" ? { code: 1 } : { stdout: "gh version 2.63.0" }) },
        claude: {
          path: "C:\\c\\claude.exe",
          run: (a) => (a[0] === "auth" ? { code: 1, stdout: '{"loggedIn":false}' } : { stdout: "2.1.341" }),
        },
      }),
    );
    const byId = Object.fromEntries(checks.map((c) => [c.id, c]));
    expect(byId.gh).toMatchObject({ status: "signed-out", fix: FIX.ghSignedOut });
    expect(byId.claude).toMatchObject({ status: "signed-out", fix: FIX.claudeSignedOut });
  });

  it("a gh auth check that times out is unknown, not signed out", async () => {
    const checks = await detectAll(
      fakeProbe({ gh: { path: "C:\\gh\\gh.exe", run: (a) => (a[0] === "auth" ? { code: null, timedOut: true } : { stdout: "gh version 2.63.0" }) } }),
    );
    expect(checks.find((c) => c.id === "gh")?.status).toBe("unknown");
  });
});

describe("a program that isn't on the PATH", () => {
  const home = process.platform === "win32" ? "C:\\Users\\me" : "/home/me";
  const probe = (claude: string, agy: string, signedIn: boolean): Probe => {
    const p = fakeProbe({ claude: { path: claude, run: (a) => (a[0] === "auth" ? { stdout: `{"loggedIn":${signedIn}}` } : { stdout: "2.1.353" }) }, agy: { path: agy, run: (a) => (a[0] === "usage" ? { stdout: signedIn ? '{"status":"SUCCESS"}' : "not signed in" } : { stdout: "1.6.0" }) } }, [claude, agy]);
    return { ...p, env: { HOME: home, USERPROFILE: home, LOCALAPPDATA: `${home}\\AppData\\Local` }, which: () => null };
  };
  const [claudeAt, agyAt] = (["claude", "agy"] as const).map((n) => usualPlaces(n, probe("", "", true).env)[0] ?? "") as [string, string];

  it("is found where its installer puts it", async () => {
    const byId = Object.fromEntries((await detectAll(probe(claudeAt, agyAt, true))).map((c) => [c.id, c]));
    expect(byId.claude).toMatchObject({ status: "ok", version: "2.1.353" });
    expect(byId.agy).toMatchObject({ status: "ok", version: "1.6.0" });
    const out = Object.fromEntries((await detectAll(probe(claudeAt, agyAt, false))).map((c) => [c.id, c]));
    // The short name wouldn't work in a terminal either.
    expect(out.claude).toMatchObject({ status: "signed-out", fix: expect.stringContaining(`"${claudeAt}" auth login`), fixIsCommand: true });
    expect(out.agy?.fix).toContain(`"${agyAt}"`);
  });

  it("is looked for in the installers' own folders", () => {
    const env = { UserProfile: "C:\\Users\\Jo Do", LOCALAPPDATA: "C:\\Users\\Jo Do\\AppData\\Local", HOME: "/home/jo" };
    expect(usualPlaces("claude", env, "win32")).toEqual(["C:\\Users\\Jo Do\\.local\\bin\\claude.exe"]);
    expect(usualPlaces("agy", env, "win32")[0]).toBe("C:\\Users\\Jo Do\\AppData\\Local\\agy\\bin\\agy.exe");
    expect(usualPlaces("claude", env, "linux")).toEqual(["/home/jo/.local/bin/claude"]);
    expect(usualPlaces("claude", {}, "win32")).toEqual([undefined]);
  });

  it.skipIf(process.platform === "win32")("is started from there", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "rt home "));
    const file = path.join(dir, ".local", "bin", "claude");
    mkdirSync(path.dirname(file), { recursive: true });
    vi.stubEnv("HOME", dir);
    vi.stubEnv("PATH", "/usr/bin:/bin");
    expect(findClaude()).toBeNull();
    writeFileSync(file, "#!/bin/sh\n", { mode: 0o755 });
    expect(findClaude()).toEqual({ file, prefixArgs: [] });
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true, force: true });
  });
});

describe("agy sign-in via agy usage --json", () => {
  const base = { code: 0, stdout: "", stderr: "", timedOut: false };
  it("SUCCESS means signed in", () => {
    expect(parseAgySignedIn({ ...base, stdout: '{"status":"SUCCESS","command":{"name":"usage"}}' })).toBe(true);
  });
  it("a failure that talks about signing in means signed out", () => {
    expect(parseAgySignedIn({ ...base, code: 1, stderr: "Error: not signed in. Run agy to log in." })).toBe(false);
    expect(parseAgySignedIn({ ...base, stdout: '{"status":"ERROR","error":"authentication required"}' })).toBe(false);
  });
  it("network errors and timeouts are unknown, not signed out", () => {
    expect(parseAgySignedIn({ ...base, code: 1, stderr: "dial tcp: connection refused" })).toBe("unknown");
    expect(parseAgySignedIn({ ...base, code: null, timedOut: true })).toBe("unknown");
    expect(parseAgySignedIn({ ...base, code: null, error: "ENOENT" })).toBe("unknown");
  });
});
