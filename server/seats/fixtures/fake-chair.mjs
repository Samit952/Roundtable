// Stands in for `claude -p --output-format stream-json --verbose` as the Chair, so planning can
// be tested without spending usage. Usage: node fake-chair.mjs <answers.json> ...claude args
// answers.json is a list; call n gets answers[n] (the last one repeats):
//   { "result": "<text>" }                  a good run whose final text is <text>
//   { "result": "...", "is_error": true }   claude reports an error
//   { ..., "rate_limit": {...} }            prints this usage line before the result
//   { "exit": 1, "stderr": "..." }          dies without an answer
//   { "hang": true }                        waits to be killed
// Each call's stdin and args are saved next to answers.json as call-<n>.json.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const [answersFile, ...args] = process.argv.slice(2);
const answers = JSON.parse(readFileSync(answersFile, "utf8"));
const dir = path.dirname(answersFile);
let n = 0;
while (existsSync(path.join(dir, `call-${n}.json`))) n++;

let input = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (d) => (input += d));
process.stdin.on("end", () => {
  writeFileSync(path.join(dir, `call-${n}.json`), JSON.stringify({ args, input, cwd: process.cwd() }));
  const a = answers[Math.min(n, answers.length - 1)];
  if (a.hang) {
    setInterval(() => {}, 1000);
    return;
  }
  if (a.exit) {
    process.stderr.write(`${a.stderr ?? ""}\n`);
    process.exit(a.exit);
  }
  const isError = a.is_error === true;
  const line = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
  line({ type: "system", subtype: "init", session_id: "fake" });
  if (a.rate_limit) line({ type: "rate_limit_event", rate_limit_info: a.rate_limit });
  process.stdout.write(
    JSON.stringify({
      type: "result",
      subtype: isError ? "error_during_execution" : "success",
      is_error: isError,
      result: a.result,
      num_turns: 1,
      session_id: "fake",
      credential_expires_at: "never logged",
    }),
  );
  process.exit(isError ? 1 : 0);
});
