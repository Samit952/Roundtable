// Stands in for `codex exec --json ... -` as the Chair, so a Codex Chair can be
// tested without spending usage. Usage: node fake-codex-chair.mjs <dir> ...codex args
// It saves each call's args and stdin as <dir>/call-<n>.json, then:
//   any "-m" in the args whose model is "gpt-unknown": fails the way codex does for a model it doesn't know
//   otherwise: answers with the text in <dir>/answer.txt
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const [dir, ...args] = process.argv.slice(2);
let n = 0;
while (existsSync(path.join(dir, `call-${n}.json`))) n++;

let input = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (d) => (input += d));
process.stdin.on("end", () => {
  writeFileSync(path.join(dir, `call-${n}.json`), JSON.stringify({ args, input, cwd: process.cwd() }));
  const out = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
  out({ type: "thread.started", thread_id: "fake-thread" });
  out({ type: "turn.started" });
  const m = args.indexOf("-m");
  if (m >= 0 && args[m + 1] === "gpt-unknown") {
    out({ type: "error", message: "The model `gpt-unknown` does not exist or you do not have access to it." });
    out({ type: "turn.failed", error: { message: "The model `gpt-unknown` does not exist or you do not have access to it." } });
    process.exit(1);
  }
  out({ type: "item.completed", item: { id: "item_0", type: "agent_message", text: readFileSync(path.join(dir, "answer.txt"), "utf8") } });
  out({ type: "turn.completed", usage: { input_tokens: 900, cached_input_tokens: 0, output_tokens: 80 } });
});
