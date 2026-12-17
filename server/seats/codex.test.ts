import { describe, expect, it } from "vitest";
import { chairCodexArgs, codexArgs, sandboxNpmEnv } from "./codex.js";

const NODE = "C:\\Program Files\\nodejs\\node.exe";
const NPM_CLI = "C:\\Program Files\\nodejs\\node_modules\\npm\\bin\\npm-cli.js";
const hasNpm = (file: string) => file === NPM_CLI;

describe("sandboxNpmEnv", () => {
  it("points npm at Node's own copy in the Windows sandbox", () => {
    const want = { npm_config_prefix: "C:\\Program Files\\nodejs" };
    expect(sandboxNpmEnv(codexArgs(), NODE, "win32", hasNpm)).toEqual(want);
    expect(sandboxNpmEnv(codexArgs({ resumeSessionId: "abc" }), NODE, "win32", hasNpm)).toEqual(want);
    expect(sandboxNpmEnv(chairCodexArgs(null, null), NODE, "win32", hasNpm)).toEqual(want);
  });

  it("changes nothing when it isn't needed", () => {
    expect(sandboxNpmEnv(codexArgs({ skipPermissions: true }), NODE, "win32", hasNpm)).toEqual({});
    expect(sandboxNpmEnv(codexArgs(), "/usr/bin/node", "linux", () => true)).toEqual({});
    expect(sandboxNpmEnv(codexArgs(), null, "win32", hasNpm)).toEqual({});
    expect(sandboxNpmEnv(codexArgs(), NODE, "win32", () => false)).toEqual({});
  });
});
