import { describe, expect, it } from "vitest";
import type { TableInfo, TaskInfo } from "../shared/types.js";
import { checkPrompt } from "./chair/prompts.js";
import { trimDiff } from "./git/github.js";
import { isSecretFile, mentionsSecretFile, redactSecrets } from "./secrets.js";

describe("files that can hold secrets", () => {
  it("are .env and its kind, not the example made to be shared", () => {
    for (const f of [".env", ".env.local", "api/.env.production", "app.env", "cert.pem", ".env.example.local", "example.env"]) expect(isSecretFile(f), f).toBe(true);
    for (const f of [".env.example", "api/.env.sample", ".env.template", ".env.production.example", "C:\\site\\.env.dist"]) expect(isSecretFile(f), f).toBe(false);
    expect(mentionsSecretFile("cat .env.example")).toBe(false);
    expect(mentionsSecretFile("cp .env.example .env")).toBe(true);
  });
});

const diff = (file: string, line: string) => `diff --git a/${file} b/${file}\n--- a/${file}\n+++ b/${file}\n@@ -1 +1,2 @@\n PORT=3000\n+${line}\n`;
const check = (patch: string) =>
  checkPrompt({ table: { maxRounds: 3 } as TableInfo, task: { id: 1, title: "Add the setting", details: "", acceptance: [] } as unknown as TaskInfo, round: 1, seat: "claude", summary: null, command: null, diff: { stat: "", patch, truncated: false } });

describe("what the Chair reads", () => {
  it("has a changed .env.example, with a value that looks real hidden", () => {
    const t = trimDiff(diff(".env.example", "MAIL_FROM=hello@example.com") + diff("api/.env.sample", "API_KEY=abcdef123456") + diff(".env", "API_KEY=abcdef123456"));
    expect(t.hidden).toEqual([".env"]);
    expect(t.patch).toContain("+MAIL_FROM=hello@example.com");
    expect(t.patch).toContain("+API_KEY=[hidden]");
    expect(t.patch).not.toContain("abcdef123456");
  });

  it("has ordinary code as it is, and says what [hidden] means only when it is there", () => {
    const code = "function login(email: string, password: string) { return { token: signJwt(email) }; }";
    expect(check(diff("login.ts", code))).toContain(code);
    expect(check(diff("login.ts", code))).not.toContain("[hidden]");
    const hidden = check(diff("login.ts", 'const apiKey = "abcdef123456";'));
    expect(hidden.indexOf('"[hidden]" below stands where')).toBeGreaterThan(0);
    expect(hidden.indexOf('"[hidden]" below stands where')).toBeLessThan(hidden.indexOf("# Task 1"));
  });

  it("keeps your own words about passwords and tokens", () => {
    for (const line of ["Forgot password: customers should get an email", "Rename resetToken: string to resetCode", "Secret: Santa page for December", "The token:\nthe header must be read before the cookie. Use maxTokens: 128000."]) expect(redactSecrets(line)).toBe(line);
  });
});
