// The demo seat (Step 14, `npm start -- --demo`): a small node script that stands in
// for `claude`, `agy` and `codex`. It writes one file in the worktree and prints a
// short, made-up session in the real program's output format, so the whole app
// (live log, notes, checks, the move to Review) works with no AI and no account.
// The script is fixed text: nothing from a task goes into it, only into the files it reads.

export const DEMO_SEAT_SCRIPT = String.raw`// Roundtable demo seat. Usage: node demo-seat.mjs <claude|agy|codex> ...ignored args
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";

const format = process.argv[2] ?? "claude";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const out = (obj) => process.stdout.write(JSON.stringify(obj) + "\n");

let title = "the task";
let taskId = "0";
try {
  const first = readFileSync(".roundtable/TASK.md", "utf8").split(/\r?\n/)[0] ?? "";
  const m = /^# Task (\d+): (.*)$/.exec(first);
  if (m) {
    taskId = m[1];
    title = m[2];
  }
} catch {}

const file = "notes/task-" + taskId + ".md";
const seatName = { claude: "Claude Code", agy: "the Antigravity CLI", codex: "the Codex CLI" }[format] ?? "a seat";
const final =
  "Done: " + title + ". I wrote the change up in " + file + " and checked the page still builds.\n\n" +
  "## For the team\n- " + file + ": " + title + " (demo change by " + seatName + ").\n- Nothing else touched.";
const id = randomUUID();
const step = Number(process.env.ROUNDTABLE_DEMO_STEP_MS) || 1200;

function write() {
  mkdirSync("notes", { recursive: true });
  writeFileSync(file, "# " + title + "\n\nA demo change made by " + seatName + " in Roundtable's demo mode.\n");
}

if (format === "agy") {
  out({ event: "init", conversation_id: id, init: { cwd: process.cwd(), model: "gemini-demo" } });
  await sleep(step);
  out({ event: "step_update", step_update: { conversation_id: id, step_index: 1, state: "DONE", step_type: "agent_response", text_delta: "Reading .roundtable/TASK.md and the team notes.\n" } });
  await sleep(step * 2);
  write();
  out({ event: "step_update", step_update: { conversation_id: id, step_index: 2, state: "DONE", step_type: "agent_response", text_delta: "Wrote " + file + ".\n" } });
  await sleep(step * 2);
  out({ event: "result", result: { conversation_id: id, status: "SUCCESS", response: final, num_turns: 2 } });
} else if (format === "codex") {
  out({ type: "thread.started", thread_id: id });
  out({ type: "turn.started" });
  await sleep(step);
  out({ type: "item.completed", item: { id: "item_0", type: "reasoning", text: "**Reading the task file**" } });
  out({ type: "item.completed", item: { id: "item_1", type: "command_execution", command: "cat .roundtable/TASK.md", aggregated_output: "", exit_code: 0, status: "completed" } });
  await sleep(step * 2);
  write();
  out({ type: "item.completed", item: { id: "item_2", type: "file_change", changes: [{ path: file, kind: "add" }], status: "completed" } });
  await sleep(step * 2);
  out({ type: "item.completed", item: { id: "item_3", type: "agent_message", text: final } });
  out({ type: "turn.completed", usage: { input_tokens: 1200, cached_input_tokens: 800, output_tokens: 90 } });
} else {
  const reset = (h) => Math.floor(Date.now() / 1000) + h * 3600;
  out({ type: "system", subtype: "init", cwd: process.cwd(), session_id: id, model: "claude-demo", permissionMode: "acceptEdits" });
  await sleep(step);
  out({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "Reading the task and the team notes first." }] } });
  out({ type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "Read", input: { file_path: ".roundtable/TASK.md" } }] } });
  out({ type: "user", message: { role: "user", content: [{ tool_use_id: "t1", type: "tool_result", content: "# Task " + taskId + ": " + title } ] } });
  await sleep(step * 2);
  write();
  out({ type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id: "t2", name: "Write", input: { file_path: file } }] } });
  out({ type: "user", message: { role: "user", content: [{ tool_use_id: "t2", type: "tool_result", content: "File written" }] } });
  out({
    type: "rate_limit_event",
    rate_limit_info: {
      status: "allowed",
      rateLimitType: "five_hour",
      unifiedWindows: { five_hour: { utilization: 0.58, resetsAt: reset(2), status: "allowed" }, seven_day: { utilization: 0.77, resetsAt: reset(80), status: "allowed" } },
    },
  });
  await sleep(step * 2);
  out({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text: final }] } });
  out({ type: "result", subtype: "success", is_error: false, num_turns: 3, result: final, session_id: id, permission_denials: [] });
}
`;
