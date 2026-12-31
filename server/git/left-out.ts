// Files a run made that .gitignore skips. They sit in the worktree, so the check
// command sees them, but no commit and no pull request ever holds them. The log, the
// Chair and the seat are told, and the files are kept when the worktree goes.
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { isSecretFile } from "../secrets.js";
import { git } from "./repo.js";
import { RT_DIR, writeRoundtableFile } from "./worktrees.js";

/** What tools make and nobody expects in a pull request. */
const GENERATED_DIR = /^(node_modules|bower_components|dist|coverage|target|obj|venv|__pycache__|\.(roundtable|git|venv|next|nuxt|output|svelte-kit|turbo|cache|parcel-cache|vite|vercel|netlify|angular|gradle|terraform|tox|nox|mypy_cache|pytest_cache|ruff_cache|nyc_output|idea|vs|vscode|claude|codex))$/i;
const GENERATED_FILE = /(\.(log|tmp|temp|pyc|pyo|class|o|obj|tsbuildinfo|swp|bak)|~|^\.DS_Store|^Thumbs\.db|^\.eslintcache)$/i;
const MAX_FILES = 500;
const MAX_BYTES = 50_000_000;
const LIST = "left-out.json";

const wanted = (rel: string) => {
  const parts = rel.split("/");
  const name = parts.pop() ?? "";
  return !parts.some((p) => GENERATED_DIR.test(p)) && !GENERATED_FILE.test(name) && !isSecretFile(name);
};

/** Ignored files in the worktree, without generated ones and secrets, in order. At most MAX_FILES. */
export async function ignoredFiles(worktree: string): Promise<string[]> {
  // "matching" names an ignored folder once instead of every file in it, so node_modules costs nothing.
  const r = await git(["status", "--porcelain", "-z", "--ignored=matching", "--untracked-files=normal"], { cwd: worktree, timeoutMs: 60_000, maxOutput: 64_000_000 });
  if (r.code !== 0) return [];
  const out: string[] = [];
  const walk = (rel: string) => {
    if (out.length >= MAX_FILES) return;
    if (!rel.endsWith("/")) return void (wanted(rel) && out.push(rel));
    // A Python environment can have any name.
    if (!wanted(`${rel}x`) || existsSync(path.join(worktree, rel, "pyvenv.cfg"))) return;
    try {
      for (const e of readdirSync(path.join(worktree, rel), { withFileTypes: true })) if (!e.isSymbolicLink()) walk(`${rel}${e.name}${e.isDirectory() ? "/" : ""}`);
    } catch {
      // gone meanwhile
    }
  };
  for (const entry of r.stdout.split("\0")) if (entry.startsWith("!! ")) walk(entry.slice(3));
  return out.sort();
}

/** The files the task's runs made so far that no commit holds. */
export function leftOutFiles(worktree: string): string[] {
  try {
    const list = JSON.parse(readFileSync(path.join(worktree, RT_DIR, LIST), "utf8")) as unknown;
    return Array.isArray(list) ? list.filter((f): f is string => typeof f === "string" && existsSync(path.join(worktree, f))) : [];
  } catch {
    return [];
  }
}

/** After a run: adds what it made to the list. `before` is what was ignored when it started. Returns the whole list. */
export async function noteLeftOut(worktree: string, before: string[]): Promise<string[]> {
  const now = await ignoredFiles(worktree);
  const earlier = new Set(before);
  const known = new Set(leftOutFiles(worktree));
  const list = now.filter((f) => known.has(f) || !earlier.has(f));
  if (list.length > 0 || known.size > 0) writeRoundtableFile(worktree, LIST, JSON.stringify(list));
  return list;
}

/** "src/lib/a.js, src/lib/b.js, and 3 more" */
export function fileList(files: string[], max = 10): string {
  return `${files.slice(0, max).join(", ")}${files.length > max ? `, and ${files.length - max} more` : ""}`;
}

/** Copies the left-out files to `dest` before their worktree goes. False = not all of them fit, or a copy failed. */
export function keepLeftOut(worktree: string, files: string[], dest: string): boolean {
  if (files.length >= MAX_FILES) return false;
  try {
    if (files.reduce((sum, f) => sum + statSync(path.join(worktree, f)).size, 0) > MAX_BYTES) return false;
    for (const f of files) {
      mkdirSync(path.dirname(path.join(dest, f)), { recursive: true });
      copyFileSync(path.join(worktree, f), path.join(dest, f));
    }
    return true;
  } catch {
    return false;
  }
}
