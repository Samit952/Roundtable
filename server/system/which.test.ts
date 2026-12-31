import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { runShell } from "../chair/check-command.js";
import { git } from "../git/repo.js";
import { packageRoot } from "../paths.js";
import { buildCmdLine, expandWinVars, freshEnv, mergePathLists, outsideEnv, parseRegQuery, pickWhereResult, quoteCmdArg, runProgram, terminalPath, which } from "./which.js";

const isWin = process.platform === "win32";

describe("pickWhereResult", () => {
  it("takes the first folder on the PATH that has one, like a terminal", () => {
    const out = [
      "C:\\Users\\me\\AppData\\Roaming\\npm\\claude",
      "C:\\Users\\me\\AppData\\Roaming\\npm\\claude.ps1",
      "C:\\Users\\me\\AppData\\Roaming\\npm\\claude.cmd",
      "C:\\Users\\me\\AppData\\Local\\Microsoft\\WindowsApps\\Claude.exe",
    ].join("\r\n");
    expect(pickWhereResult(out)).toBe("C:\\Users\\me\\AppData\\Roaming\\npm\\claude.cmd");
  });

  it("prefers .exe over .cmd in one folder and skips .ps1 and extensionless shims", () => {
    expect(pickWhereResult(["C:\\old\\agy.ps1", "C:\\Agy\\agy", "C:\\Agy\\agy.cmd", "C:\\agy\\agy.exe", "C:\\new\\agy.exe"].join("\r\n"))).toBe("C:\\agy\\agy.exe");
  });

  it("takes the .cmd when there is no .exe", () => {
    const out = "C:\\npm\\claude\r\nC:\\npm\\claude.ps1\r\nC:\\npm\\claude.cmd\r\n";
    expect(pickWhereResult(out)).toBe("C:\\npm\\claude.cmd");
  });

  it("returns null when only a .ps1 exists", () => {
    expect(pickWhereResult("C:\\npm\\x.ps1\r\nC:\\npm\\x")).toBeNull();
  });

  it("ignores where.exe INFO lines", () => {
    expect(pickWhereResult("INFO: Could not find files for the given pattern(s).")).toBeNull();
  });

  it("keeps the first .exe when there are two", () => {
    expect(pickWhereResult("C:\\a\\git.exe\nC:\\b\\git.exe")).toBe("C:\\a\\git.exe");
  });
});

describe("what a project's own commands get", () => {
  const bin = path.join(packageRoot, "node_modules", ".bin");
  const before = { ...process.env };
  afterEach(() => {
    for (const k of Object.keys(process.env)) if (!(k in before)) delete process.env[k];
    Object.assign(process.env, before);
  });
  /** As `npm start` leaves it. */
  const startedByNpm = () => {
    const key = Object.keys(process.env).find((k) => k.toLowerCase() === "path") ?? "PATH";
    process.env[key] = [bin, path.join(path.dirname(packageRoot), "node_modules", ".bin"), path.join("x", "node-gyp-bin"), process.env[key]].join(path.delimiter);
    Object.assign(process.env, { npm_lifecycle_event: "start", npm_package_name: "roundtable", INIT_CWD: packageRoot, npm_config_registry: "https://npm.example.com" });
  };

  it("holds none of Roundtable's tools when npm started Roundtable", async () => {
    startedByNpm();
    for (const env of [freshEnv(), outsideEnv()]) {
      const paths = (env.PATH ?? env.Path ?? "").split(path.delimiter);
      expect(paths.filter((p) => /node_modules.\.bin$|node-gyp-bin$/.test(p))).toEqual([]);
      expect([env.npm_package_name, env.npm_lifecycle_event, env.INIT_CWD]).toEqual([undefined, undefined, undefined]);
      // Your own settings go through.
      expect(env.npm_config_registry).toBe("https://npm.example.com");
    }
    const dir = mkdtempSync(path.join(tmpdir(), "rt outside "));
    try {
      expect(await runShell("tsc --version", dir, { timeoutMs: 20_000 })).toMatchObject({ passed: false });
      // Commit hooks run through git.
      await git(["init", "-q"], { cwd: dir });
      expect((await git(["-c", "alias.t=!tsc --version", "t"], { cwd: dir })).code).not.toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("holds none of Roundtable's own settings", () => {
    Object.assign(process.env, { ROUNDTABLE_TOKEN: "made-up", ROUNDTABLE_PORT: "4545", ROUNDTABLE_DATA_DIR: "x", ROUNDTABLE_DEV: "1" });
    for (const env of [freshEnv(), outsideEnv()]) expect(Object.keys(env).filter((k) => k.startsWith("ROUNDTABLE_") && k !== "ROUNDTABLE_DEMO_STEP_MS")).toEqual([]);
    expect(freshEnv({ ROUNDTABLE_RUN: "7" }).ROUNDTABLE_RUN).toBe("7");
  });

  it("keeps a node_modules/.bin that is on your own PATH", () => {
    const own = path.resolve("tools", "node_modules", ".bin");
    const PATH = [own, bin, "/usr/bin"].join(path.delimiter);
    expect(outsideEnv({ PATH }).PATH).toBe([own, "/usr/bin"].join(path.delimiter));
    expect(outsideEnv({ PATH: [bin, "/usr/bin", own].join(path.delimiter), npm_lifecycle_event: "dev" }).PATH).toBe(["/usr/bin", own].join(path.delimiter));
  });
});

describe("PATH helpers", () => {
  it("parses reg.exe output", () => {
    const out = "\r\nHKEY_CURRENT_USER\\Environment\r\n    Path    REG_EXPAND_SZ    %USERPROFILE%\\bin;C:\\Tools\r\n\r\n";
    expect(parseRegQuery(out)).toBe("%USERPROFILE%\\bin;C:\\Tools");
  });

  it("expands %VARS% case-insensitively and leaves unknown ones", () => {
    expect(expandWinVars("%userprofile%\\bin;%NOPE%", { USERPROFILE: "C:\\Users\\me" })).toBe("C:\\Users\\me\\bin;%NOPE%");
  });

  it("keeps the order of the terminal Roundtable was started in, and adds what was installed since", () => {
    // A version manager put its Node first for this window only.
    const path_ = terminalPath(["fnm-node-24", "windows", "node-18"], ["windows", "node-18", "git"], ["npm", "new-tool"]);
    expect(path_).toBe(["fnm-node-24", "windows", "node-18", "git", "npm", "new-tool"].join(path.delimiter));
  });

  it("merges PATH lists without duplicates", () => {
    const merged = mergePathLists(["C:\\a", "C:\\b\\"], ["c:\\B", "C:\\c", ""]);
    // Compare the joined string: on Mac and Linux the delimiter is ":", which "C:\\a" also holds.
    expect(merged).toBe((isWin ? ["C:\\a", "C:\\b\\", "C:\\c"] : ["C:\\a", "C:\\b\\", "c:\\B", "C:\\c"]).join(path.delimiter));
  });
});

describe("cmd.exe quoting", () => {
  it("quotes and escapes special characters", () => {
    expect(quoteCmdArg("a b")).toBe('^"a b^"');
    expect(quoteCmdArg("x&y")).toBe('^"x^&y^"');
    expect(quoteCmdArg("100%")).toBe('^"100^%^"');
  });

  it("doubles trailing backslashes so they don't eat the closing quote", () => {
    expect(quoteCmdArg("C:\\dir\\")).toBe('^"C:\\dir\\\\^"');
  });

  it("keeps an empty argument as an empty pair of quotes (--tools \"\")", () => {
    expect(quoteCmdArg("")).toBe('^"^"');
    expect(buildCmdLine("C:\\x\\claude.cmd", ["--tools", "", "-p"])).toBe('""C:\\x\\claude.cmd" ^"--tools^" ^"^" ^"-p^""');
  });

  it("refuses quotes and line breaks", () => {
    expect(() => quoteCmdArg('say "hi"')).toThrow();
    expect(() => quoteCmdArg("a\nb")).toThrow();
  });

  it("wraps the whole line in outer quotes for /s", () => {
    expect(buildCmdLine("C:\\x y\\t.cmd", ["--v"])).toBe('""C:\\x y\\t.cmd" ^"--v^""');
    expect(buildCmdLine("C:\\x y\\t.cmd", [])).toBe('""C:\\x y\\t.cmd""');
    expect(() => buildCmdLine("C:\\100%\\t.cmd", [])).toThrow();
  });
});

describe.skipIf(isWin)("a look that gets no answer in time", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "rt slow "));
  const env = { PATH: `${dir}${path.delimiter}/usr/bin${path.delimiter}/bin` };
  const [slow, there] = [path.join(dir, "slow"), path.join(dir, "seat")];
  // Stands still once for each time the file "slow" is made.
  writeFileSync(path.join(dir, "which"), `#!/bin/sh\nif [ -e "${slow}" ]; then rm "${slow}"; exec sleep 5; fi\n[ -e "${dir}/$1" ] && echo "${dir}/$1"\n`, { mode: 0o755 });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("doesn't say that the program is gone", () => {
    writeFileSync(there, "");
    writeFileSync(slow, "");
    expect(which("seat", env, 500)).toBe(there); // looked for once more
    writeFileSync(slow, "");
    expect(which("seat", env, 500)).toBe(there); // it is where it was
    rmSync(there);
    writeFileSync(slow, "");
    expect(which("seat", env, 500)).toBeNull();
  });
});

describe.skipIf(!isWin)("spawning a real .cmd (Windows)", () => {
  // A folder with spaces and cmd specials in its name, like OneDrive\Desktop\My Projects.
  const dir = mkdtempSync(path.join(tmpdir(), "rt which (a&b) "));
  writeFileSync(path.join(dir, "echo.js"), "console.log(JSON.stringify(process.argv.slice(2)))");
  writeFileSync(path.join(dir, "echo-args.cmd"), `@"${process.execPath}" "%~dp0echo.js" %*\r\n`);
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("passes arguments with spaces and cmd specials through unchanged", async () => {
    const args = ["plain", "", "has space", "C:\\My Projects\\x", "a&b|c", "100%", "%PATH%", "(x)", "<y>", "^z", "trail\\"];
    const r = await runProgram(path.join(dir, "echo-args.cmd"), args);
    expect(r.error).toBeUndefined();
    expect(r.code).toBe(0);
    expect(JSON.parse(r.stdout.trim())).toEqual(args);
  });

  it("finds a real program with where.exe", () => {
    expect(which("cmd")?.toLowerCase()).toMatch(/cmd\.exe$/);
    expect(which("roundtable-surely-not-installed")).toBeNull();
  });

  it("kills a program that runs past its timeout", async () => {
    writeFileSync(path.join(dir, "hang.cmd"), `@"${process.execPath}" -e "setTimeout(()=>{}, 60000)"\r\n`);
    const r = await runProgram(path.join(dir, "hang.cmd"), [], { timeoutMs: 1000 });
    expect(r.timedOut).toBe(true);
  });
});
