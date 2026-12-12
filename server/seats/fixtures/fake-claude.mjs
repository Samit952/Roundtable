// Stands in for `claude`, `agy` and `codex` in tests (the fixture says which), so a run can be tested end to end without
// spending any usage. Usage: node fake-claude.mjs <fixture.jsonl> <mode> ...claude args
//   replay  append a line to README.md, print the recorded output, exit 0
//   quiet   the same, but the reply has no "For the team" block
//   wait    the same, but the reply sets README.md aside in a "Waiting on files" block
//   hang    print the first recorded line, then wait to be killed
//   busy    print the first two lines (a tool call starts), then wait to be killed
//   fail    print the first line and an error result, exit 1
// It writes what it was given to .roundtable/seen.json for the test to check.
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";

const [fixture, mode, ...args] = process.argv.slice(2);
const lines = readFileSync(fixture, "utf8").split(/\r?\n/).filter(Boolean);

writeFileSync(
  ".roundtable/seen.json",
  JSON.stringify({ args, cwd: process.cwd(), taskFile: existsSync(".roundtable/TASK.md"), contextFile: existsSync(".roundtable/CONTEXT.md") }),
);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

if (mode === "replay" || mode === "quiet" || mode === "wait") {
  appendFileSync("README.md", "Hello from Roundtable.\n");
  for (const line of lines) {
    const out =
      mode === "quiet"
        ? line.replaceAll("For the team", "Wrap-up")
        : mode === "wait"
          ? line.replaceAll("## For the team", "## Waiting on files\\n- `README.md`: add the hello line under the heading\\n\\n## For the team")
          : line;
    process.stdout.write(`${out}\n`);
    await sleep(2);
  }
  process.stderr.write("a harmless warning on stderr\n");
  process.exit(0);
} else if (mode === "hang" || mode === "busy") {
  process.stdout.write(`${lines[0]}\n`);
  if (mode === "busy") process.stdout.write(`${lines[1]}\n`);
  setInterval(() => {}, 1000);
} else {
  process.stdout.write(`${lines[0]}\n`);
  const first = JSON.parse(lines[0]);
  const agy = first.event !== undefined;
  const codex = typeof first.type === "string" && first.type.startsWith("thread.");
  const failure = agy
    ? { event: "result", result: { status: "ERROR", response: "", error: "Something broke", num_turns: 1 } }
    : codex
      ? { type: "turn.failed", error: { message: "Something broke" } }
      : { type: "result", subtype: "error_during_execution", is_error: true, result: "Something broke", num_turns: 1 };
  process.stdout.write(`${JSON.stringify(failure)}\n`);
  process.exit(1);
}
