import { describe, expect, it } from "vitest";
import type { RunEventData } from "../shared/types.js";
import { AgyStreamParser } from "./seats/agy-stream.js";
import { ClaudeStreamParser } from "./seats/claude-stream.js";
import { CodexStreamParser } from "./seats/codex-stream.js";
import { SecretLines, hideSecretOutput, mentionsSecretFile } from "./secrets.js";
import { world } from "./world.kit.js";

const BODY = ["MIIEowIBAAKCAQEAfakefakefakefakefake0123456789ABCDEFGHIJKLMNOPQR", "fakefakefakefake0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijkl", "Zm9vYmFy"];
const KEY = ["-----BEGIN RSA PRIVATE KEY-----", ...BODY, "-----END RSA PRIVATE KEY-----"];
const PARSERS = [ClaudeStreamParser, CodexStreamParser, AgyStreamParser];
const texts = (events: RunEventData[]) => events.map((e) => ("text" in e ? e.text : "")).join("\n");

describe("a private key over several lines", () => {
  it("shows as one [hidden], and what comes after it is there again", () => {
    const lines = new SecretLines();
    expect(["reading the key", ...KEY, "it has no passphrase"].map((l) => lines.hide(l)).filter((l) => l !== null)).toEqual(["reading the key", "[hidden]", "it has no passphrase"]);
    const cut = new SecretLines();
    expect([...KEY.slice(0, 3), "Error: stopped here", "next line"].map((l) => cut.hide(l))).toEqual(["[hidden]", null, null, "Error: stopped here", "next line"]);
  });

  it("stays out of the log of every AI", () => {
    for (const Parser of PARSERS) {
      const p = new Parser();
      const said = texts([...p.push([...KEY, "all done"].join("\r\n") + "\n"), ...p.end()]);
      for (const l of BODY) expect(said, Parser.name).not.toContain(l);
      expect(said).toBe("[hidden]\nall done");
    }
  });

  it("stays out of the log and the reason when a program prints it as an error", async () => {
    const w = world();
    try {
      const t = w.task("Read the key");
      await w.run(t.id, `console.error(${JSON.stringify([...KEY, "can't read it"].join("\n"))}); process.exit(1);`);
      const log = w.log(t.id);
      for (const l of BODY) expect(log).not.toContain(l);
      expect(log).toContain("can't read it");
    } finally {
      w.close();
    }
  });
});

describe("what a tool read from a secret file", () => {
  it("is hidden for every common way to name one", () => {
    for (const c of ["cat .env*", "cat .env.*", "Get-ChildItem .env* | Get-Content", "git show HEAD:.env", "cat api/.env.{local,prod}", "cat {.env,README.md}", "cat .envrc", "rg KEY --glob=.env*"]) expect(mentionsSecretFile(c), c).toBe(true);
    for (const c of ["cat .env.example", "cat .env.example*", "npm run build", "cat src/env.ts", "ls *"]) expect(mentionsSecretFile(c), c).toBe(false);
  });

  it("is hidden in the lines of a search or a diff, and the rest stays", () => {
    expect(hideSecretOutput(["src/db.ts:3:const url = env.DB", ".env:1:DB=kitchen-sink", "./api/.env.local:DB=kitchen-sink", "C:\\my site\\.env:12:DB=kitchen-sink", ".env-2-HOST=kitchen-sink"].join("\n"))).toBe(
      ["src/db.ts:3:const url = env.DB", ".env: [hidden]", "./api/.env.local: [hidden]", "C:\\my site\\.env: [hidden]", ".env: [hidden]"].join("\n"),
    );
    const diff = ["commit 1234567", "diff --git a/.env b/.env", "@@ -0,0 +1 @@", "+DB=kitchen-sink", "diff --git a/a.ts b/a.ts", "+const a = 1;"].join("\n");
    expect(hideSecretOutput(diff)).toBe(["commit 1234567", "diff --git a/.env b/.env", "[hidden]", "diff --git a/a.ts b/a.ts", "+const a = 1;"].join("\n"));
    expect(hideSecretOutput("==> .env <==\nDB=kitchen-sink\n\n==> a.txt <==\nhello")).toBe("==> .env <==\n[hidden]\n==> a.txt <==\nhello");
  });

  it("leaves ordinary output as it is", () => {
    for (const s of ["Error: a.b.key: missing", "12:30:01 started", "src/a.ts:3:5 - error TS2322: no", "https://example.com/x"]) expect(hideSecretOutput(s)).toBe(s);
  });

  it("stays out of the log of every AI", () => {
    const secret = "DB=kitchen-sink";
    const json = (o: unknown) => `${JSON.stringify(o)}\n`;
    const claude = (input: object, out: string) => texts(new ClaudeStreamParser().push(json({ type: "assistant", message: { content: [{ type: "tool_use", id: "t", name: "Grep", input }] } }) + json({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t", content: out }] } })));
    expect(claude({ pattern: "DB", glob: ".env*" }, secret)).not.toContain("kitchen");
    expect(claude({ pattern: "DB" }, `.env:1:${secret}`)).not.toContain("kitchen");
    const codex = (command: string, out: string) => texts(new CodexStreamParser().push(json({ type: "item.completed", item: { id: "i", type: "command_execution", command, aggregated_output: out, exit_code: 0, status: "completed" } })));
    expect(codex("cat .env*", secret)).not.toContain("kitchen");
    expect(codex("git grep -n DB", `.env:1:${secret}`)).not.toContain("kitchen");
    const agy = (parameters: object, output: string) => texts(["ACTIVE", "DONE"].flatMap((state) => new AgyStreamParser().push(json({ event: "step_update", step_update: { step_index: 2, state, step_type: "tool", tool_name: "x", tool_info: { name: "x", parameters, output } } }))));
    expect(agy({ CommandLine: "type .env*" }, secret)).not.toContain("kitchen");
    expect(agy({ Query: "DB" }, `.env:1:${secret}`)).not.toContain("kitchen");
  });
});
