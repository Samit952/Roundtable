import { describe, expect, it } from "vitest";
import { checkCommandProblem } from "./check-command.js";

describe("the check command box", () => {
  it("refuses what cmd would run only half of", () => {
    for (const line of ["npm.cmd run build ; npm.cmd test", "npm.cmd run build; npm.cmd test", "npm.cmd run build ;npm.cmd test"]) expect(checkCommandProblem(line, true)).toMatch(/&&/);
    for (const line of [".\\check.ps1", "check.ps1 -Fast", "npm.cmd test && scripts\\check.ps1", '".\\my check.ps1"']) expect(checkCommandProblem(line, true)).toMatch(/powershell/);
  });

  it("takes everything else", () => {
    for (const line of ["npm.cmd run check", "npm.cmd run build && npm.cmd test", 'node -e "a(); b()"', "set PATH=tools;%PATH% && npm.cmd test", "powershell -ExecutionPolicy Bypass -File check.ps1", "pwsh -c \"a ; b\""]) expect(checkCommandProblem(line, true)).toBeNull();
    // sh joins commands with ; as well.
    expect(checkCommandProblem("npm test ; npm run lint", false)).toBeNull();
  });
});
