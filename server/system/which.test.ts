import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { buildCmdLine, expandWinVars, mergePathLists, parseRegQuery, pickWhereResult, quoteCmdArg, runProgram, which } from "./which.js";

const isWin = process.platform === "win32";

describe("pickWhereResult", () => {
  it("prefers .exe over .cmd and skips .ps1 and extensionless shims", () => {
    const out = [
      "C:\\Users\\me\\AppData\\Roaming\\npm\\agy",
      "C:\\Users\\me\\AppData\\Roaming\\npm\\agy.ps1",
      "C:\\Users\\me\\AppData\\Roaming\\npm\\agy.cmd",
      "C:\\Program Files\\Agy\\agy.exe",
    ].join("\r\n");
    expect(pickWhereResult(out)).toBe("C:\\Program Files\\Agy\\agy.exe");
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

describe("PATH helpers", () => {
  it("parses reg.exe output", () => {
    const out = "\r\nHKEY_CURRENT_USER\\Environment\r\n    Path    REG_EXPAND_SZ    %USERPROFILE%\\bin;C:\\Tools\r\n\r\n";
    expect(parseRegQuery(out)).toBe("%USERPROFILE%\\bin;C:\\Tools");
  });

  it("expands %VARS% case-insensitively and leaves unknown ones", () => {
    expect(expandWinVars("%userprofile%\\bin;%NOPE%", { USERPROFILE: "C:\\Users\\me" })).toBe("C:\\Users\\me\\bin;%NOPE%");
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

describe.skipIf(!isWin)("spawning a real .cmd (Windows)", () => {
  // A folder with spaces and cmd specials in its name, like OneDrive\Desktop\Claude For Fun.
  const dir = mkdtempSync(path.join(tmpdir(), "rt which (a&b) "));
  writeFileSync(path.join(dir, "echo.js"), "console.log(JSON.stringify(process.argv.slice(2)))");
  writeFileSync(path.join(dir, "echo-args.cmd"), `@"${process.execPath}" "%~dp0echo.js" %*\r\n`);
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("passes arguments with spaces and cmd specials through unchanged", async () => {
    const args = ["plain", "", "has space", "C:\\Claude For Fun\\x", "a&b|c", "100%", "%PATH%", "(x)", "<y>", "^z", "trail\\"];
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
