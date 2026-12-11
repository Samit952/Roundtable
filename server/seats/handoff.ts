// Handoff seats (A5): the Gemini app and ChatGPT can't be driven, so Roundtable
// builds one prompt with everything they need and the user carries it over.
// The prompt holds the task, the done-when list, the shared context and the
// contents of a few files the task names. Never a `.env` file or a secret (A14 rule 6).
import { closeSync, lstatSync, openSync, readSync } from "node:fs";
import path from "node:path";
import { SEAT_INFO, type SeatId, type TaskInfo } from "../../shared/types.js";
import { git } from "../git/repo.js";
import { redactSecrets, isSecretFile } from "../secrets.js";

/** Most files whose contents go into one prompt. */
export const MAX_FILES = 5;
/** Most bytes read from one file; a longer file is cut and says so. */
export const MAX_FILE_BYTES = 20_000;
/** Most bytes of file contents in one prompt. */
export const MAX_TOTAL_BYTES = 60_000;

export type PromptFile = { path: string; content: string; truncated: boolean };

/** Path-like words in the task: `src/app.ts`, `README.md`, `web\\index.css`, `docs/`. Quotes and trailing punctuation are dropped. */
export function pathWords(text: string): string[] {
  const words = text.split(/[\s"'`<>()[\]{},;]+/);
  const out: string[] = [];
  for (const w of words) {
    const cleaned = w.replace(/^[.:]+(?=[^./\\])/, "").replace(/[.:!?]+$/, "").replace(/\\/g, "/");
    if (!cleaned || cleaned.length > 260) continue;
    const hasSlash = cleaned.includes("/");
    const hasExt = /[^/]\.[A-Za-z0-9]{1,8}$/.test(cleaned);
    if (hasSlash || hasExt) out.push(cleaned.replace(/^\.\//, ""));
  }
  return [...new Set(out)];
}

/**
 * Which tracked files the task names, best match first. Only files git tracks
 * can match, so `..`, absolute paths and untracked secrets never get in. A bare
 * file name (`README.md`) matches only when exactly one tracked file has it.
 */
export function matchFiles(words: string[], tracked: string[]): string[] {
  const byLower = new Map(tracked.map((f) => [f.toLowerCase(), f]));
  const byName = new Map<string, string[]>();
  for (const f of tracked) {
    const name = (f.split("/").pop() ?? f).toLowerCase();
    byName.set(name, [...(byName.get(name) ?? []), f]);
  }
  const out: string[] = [];
  for (const w of words) {
    const lower = w.toLowerCase();
    const exact = byLower.get(lower);
    if (exact) {
      out.push(exact);
      continue;
    }
    if (!w.includes("/")) {
      const same = byName.get(lower);
      if (same?.length === 1 && same[0]) out.push(same[0]);
    }
  }
  return [...new Set(out)];
}

function readHead(file: string, max: number): { text: string; truncated: boolean } | null {
  try {
    if (!lstatSync(file).isFile()) return null;
    const fd = openSync(file, "r");
    try {
      const buf = Buffer.alloc(max + 1);
      const n = readSync(fd, buf, 0, max + 1, 0);
      const bytes = buf.subarray(0, Math.min(n, max));
      if (bytes.includes(0)) return null; // binary
      return { text: bytes.toString("utf8"), truncated: n > max };
    } finally {
      closeSync(fd);
    }
  } catch {
    return null;
  }
}

/** The files the task names, read from the worktree, with secrets left out and limits applied. */
export async function taskFiles(worktree: string, task: Pick<TaskInfo, "title" | "details" | "acceptance">): Promise<PromptFile[]> {
  const words = pathWords([task.title, task.details, ...task.acceptance].join("\n"));
  if (words.length === 0) return [];
  const ls = await git(["ls-files", "-z"], { cwd: worktree });
  if (ls.code !== 0) return [];
  const tracked = ls.stdout.split("\0").filter(Boolean);
  const out: PromptFile[] = [];
  let total = 0;
  for (const rel of matchFiles(words, tracked)) {
    if (out.length >= MAX_FILES || total >= MAX_TOTAL_BYTES) break;
    if (isSecretFile(rel)) continue;
    const full = path.join(worktree, ...rel.split("/"));
    const read = readHead(full, Math.min(MAX_FILE_BYTES, MAX_TOTAL_BYTES - total));
    if (!read) continue;
    total += Buffer.byteLength(read.text);
    out.push({ path: rel, content: redactSecrets(read.text), truncated: read.truncated });
  }
  return out;
}

/** A fence long enough that the file's own backticks can't close it. */
function fenceFor(text: string): string {
  const longest = Math.max(2, ...(text.match(/`+/g) ?? []).map((m) => m.length));
  return "`".repeat(longest + 1);
}

/** The whole prompt, ready to paste (pure, tested). */
export function buildHandoffPrompt(o: { seat: SeatId; task: TaskInfo; context: string; files: PromptFile[]; projectName: string; feedback?: string | null }): string {
  const { task } = o;
  const name = SEAT_INFO[o.seat].name;
  const lines = [
    `You are the ${name} seat on a small team of AIs working on the project "${o.projectName}". The user will paste this message to you, and then paste your answer back to the team.`,
    "",
    `# Task ${task.id}: ${redactSecrets(task.title)}`,
    "",
    redactSecrets(task.details).trim() || redactSecrets(task.title),
    "",
    "## Done when",
  ];
  if (task.acceptance.length > 0) for (const c of task.acceptance) lines.push(`- ${redactSecrets(c)}`);
  else lines.push("- The task above is done and the answer is clear enough to use as it is.");

  if (o.feedback?.trim()) lines.push("", "## Feedback on the last answer", "Fix these in your new answer:", "", redactSecrets(o.feedback).trim());

  lines.push("", "## Team context", "", redactSecrets(o.context).trim());

  if (o.files.length > 0) {
    lines.push("", "## Files the task mentions");
    for (const f of o.files) {
      const fence = fenceFor(f.content);
      lines.push("", `### ${f.path}${f.truncated ? " (cut short)" : ""}`, fence, f.content.replace(/\s+$/, ""), fence);
    }
  }

  lines.push(
    "",
    "## How to answer",
    "- Answer here in the chat. You can't change files in the project, so give the finished text, ideas or code in your answer.",
    "- Keep what the user must copy easy to find.",
    "- Don't ask for passwords, keys or other secrets.",
    "- End your answer with a short block that starts with the heading `## For the team`: what you did, and anything the other seats must know (1 to 5 lines).",
    "",
  );
  return lines.join("\n");
}
