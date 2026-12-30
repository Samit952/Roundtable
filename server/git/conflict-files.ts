// The files of a merge that stopped on conflicts: which ones, how each of them
// conflicts, and which aren't settled yet. Most hold marker lines (<<<<<<<). Some
// can't: a picture, or a file that one side deleted. Git leaves one version of those
// in the folder and says nothing in the file, so somebody has to decide about each.
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync, readlinkSync } from "node:fs";
import { rm } from "node:fs/promises";
import path from "node:path";
import { git } from "./repo.js";
import { writeRoundtableFile } from "./worktrees.js";

/** Every merge into a task's branch runs with these, whatever your own git settings say: plain markers, and a conflict you solved before still counts as one that has to be looked at. */
export const MERGE_SETTINGS = ["-c", "merge.conflictStyle=merge", "-c", "rerere.autoupdate=false"];

const RECORD = "conflict.json";
/** Where the seat writes what it decided about files without marker lines. */
export const DECIDED = ".roundtable/DECIDED.md";
/** The other side's version of files git can't mix. */
const THEIRS = ".roundtable/theirs";
const MAX = 64_000_000;

/** A conflicted file. `how` is null when it holds marker lines, and else says what each side did. */
export type Conflict = { path: string; how: string | null };
type Kept = Conflict & { was: string | null };

/** What isn't settled: marker lines that are still there, and files nobody decided about. */
export type Unsettled = { markers: string[]; undecided: string[] };

/** What a file holds right now, or null when there is no such file. For a submodule: the commit it is at. */
async function fingerprint(worktree: string, file: string): Promise<string | null> {
  const full = path.join(worktree, file);
  const submodule = existsSync(path.join(full, ".git")) ? await headOf(full) : null;
  try {
    const at = lstatSync(full);
    if (at.isSymbolicLink()) return `link:${readlinkSync(full)}`;
    return at.isFile() ? createHash("sha256").update(readFileSync(full)).digest("hex") : `folder:${submodule ?? ""}`;
  } catch {
    return null;
  }
}

function fileText(worktree: string, file: string): string {
  try {
    const full = path.join(worktree, file);
    return lstatSync(full).isFile() ? readFileSync(full, "utf8") : "";
  } catch {
    return "";
  }
}

/** A UTF-16 file reads the same without its zero bytes. */
const lines = (text: string) => text.replace(/\0/g, "").split("\n").map((l) => l.trimEnd());
/** Seven signs, or more: in a file that both sides renamed, or when .gitattributes asks for longer ones (conflict-marker-size). */
const MARKER = /^(<{7,}|>{7,})( |$)|^\|{7,} /;
const count = (all: string[], line: string) => all.filter((l) => l === line).length;

/**
 * Does a merged file still hold conflict markers? Lines that one of the two sides has
 * too belong in the file. A ======= line also underlines a heading in Markdown: it
 * counts as one when a side has it under the same line, or has as many of them.
 */
export function holdsMarkers(text: string, sides: string[], titles: string[] = []): boolean {
  const own = lines(text);
  if (!own.some((l) => /^([<>|=])\1{6}/.test(l))) return false;
  const known = sides.map(lines);
  if (own.some((l) => MARKER.test(l) && count(own, l) > Math.max(0, ...known.map((s) => count(s, l))))) return true;
  const under = (all: string[]) => all.flatMap((l, i) => (l === "=======" ? [all[i - 1] ?? ""] : []));
  const headings = [...known, ...titles.map(lines)].map(under);
  const here = under(own);
  return here.some((h) => !headings.some((s) => s.includes(h))) && here.length > Math.max(0, ...headings.map((s) => s.length));
}

/** Which of these files still hold markers. `sides`: the commits that were merged. `titles`: more commits whose headings count. */
export async function filesWithMarkers(worktree: string, files: string[], sides: string[], titles: string[] = []): Promise<string[]> {
  const out: string[] = [];
  const at = (commits: string[], file: string) => Promise.all(commits.map(async (c) => (await git(["cat-file", "blob", `${c}:${file}`], { cwd: worktree, maxOutput: MAX })).stdout));
  for (const file of new Set(files)) {
    const text = fileText(worktree, file);
    if (holdsMarkers(text, []) && holdsMarkers(text, await at(sides, file), await at(titles, file))) out.push(file);
  }
  return out;
}

/** The commit being merged, or null when no merge is open. */
export async function mergeHead(worktree: string): Promise<string | null> {
  const r = await git(["rev-parse", "--verify", "--quiet", "MERGE_HEAD"], { cwd: worktree });
  return r.code === 0 ? r.stdout.trim() : null;
}

const headOf = async (folder: string) => (await git(["rev-parse", "HEAD"], { cwd: folder })).stdout.trim();

/** Git's id for each version of an unmerged path: 1 = before both, 2 = this branch, 3 = the other side. */
type Stages = Map<string, { id: string; /** Not a file with lines of its own: a link, or a submodule. */ kind: "file" | "link" | "submodule" }>;
const KINDS: Record<string, "link" | "submodule"> = { "120000": "link", "160000": "submodule" };

/** Unmerged paths and which versions git has of each. */
async function unmerged(worktree: string): Promise<Map<string, Stages>> {
  const r = await git(["ls-files", "--unmerged", "-z"], { cwd: worktree, timeoutMs: 60_000, maxOutput: MAX });
  const out = new Map<string, Stages>();
  for (const line of r.stdout.split("\0")) {
    const m = /^(\d+) ([0-9a-f]+) ([123])\t([\s\S]+)$/.exec(line);
    if (m?.[1] && m[2] && m[3] && m[4]) out.set(m[4], (out.get(m[4]) ?? new Map()).set(m[3], { id: m[2], kind: KINDS[m[1]] ?? "file" }));
  }
  return out;
}

/** The paths of a merge that git calls unmerged. */
export async function unmergedFiles(worktree: string): Promise<string[]> {
  return [...(await unmerged(worktree)).keys()];
}

const isFiles = (stages: Stages) => ["2", "3"].every((s) => stages.get(s)?.kind === "file");

function describe(stages: Stages, from: string, copy: string | null = null): string {
  const has = [...stages.keys()].sort().join("");
  if (has === "12") return `deleted on ${from}, changed on this branch. The folder still has it. Delete it if it should be gone.`;
  if (has === "13") return `deleted on this branch, changed on ${from}. The folder has it again, as it is on ${from}. Delete it if it should be gone.`;
  if (has === "1") return `gone on both sides, probably renamed on each. Look for its new names in this list.`;
  if (has === "2") return `only this branch has a file with this name, because both sides moved or renamed something here.`;
  if (has === "3") return `only ${from} has a file with this name, because both sides moved or renamed something here.`;
  const theirs = stages.get("3");
  if (theirs?.kind === "submodule" && stages.get("2")?.kind === "submodule") return `a submodule that both sides moved to another commit. The folder has this branch's one. The one from ${from} is ${theirs.id}: run git checkout with it inside that folder to take it.`;
  return `changed on both sides, and git can't mix the two. The folder has this branch's version.${copy ? ` The one from ${from} is in ${copy}` : ""}`;
}

function readRecord(worktree: string, head: string): Kept[] | null {
  try {
    const r = JSON.parse(fileText(worktree, `.roundtable/${RECORD}`)) as { head?: string; files?: Kept[] };
    return r.head === head && Array.isArray(r.files) ? r.files : null;
  } catch {
    return null;
  }
}

/** A text file whose markers are gone and that is neither side's version anymore. */
async function resolved(worktree: string, file: string, stages: Stages): Promise<boolean> {
  return isFiles(stages) && !(await isBinary(worktree, file)) && (await touched(worktree, file, stages));
}

/** Has the other side's commit of a submodule ready, since a seat can't fetch it. */
async function fetchTheirs(folder: string, stages: Stages): Promise<void> {
  const theirs = stages.get("3");
  if (theirs?.kind !== "submodule" || !existsSync(path.join(folder, ".git"))) return;
  if ((await git(["cat-file", "-e", `${theirs.id}^{commit}`], { cwd: folder })).code !== 0) await git(["fetch", "--quiet", "origin"], { cwd: folder, timeoutMs: 2 * 60_000 });
}

/** Right after a merge stopped: notes how every file conflicts, and what the folder holds of it now. */
export async function noteConflicts(worktree: string, from: string): Promise<Conflict[]> {
  const head = (await mergeHead(worktree)) ?? "";
  for (const f of [DECIDED, THEIRS]) await rm(path.join(worktree, f), { recursive: true, force: true });
  const files: Kept[] = [];
  for (const [file, stages] of await unmerged(worktree)) {
    const both = stages.has("2") && stages.has("3");
    let how: string | null = null;
    if (!both || (!holdsMarkers(fileText(worktree, file), []) && !(await resolved(worktree, file, stages)))) {
      const copied = both && (await git(["checkout-index", "--stage=3", `--prefix=${THEIRS}/`, "--", file], { cwd: worktree })).code === 0;
      how = describe(stages, from, copied ? `${THEIRS}/${file}` : null);
      if (holdsMarkers(fileText(worktree, file), [])) how += " Both sides' lines are in it, with conflict markers around them: keep what both are for and take the marker lines out.";
      await fetchTheirs(path.join(worktree, file), stages);
    }
    files.push({ path: file, how, was: await fingerprint(worktree, file) });
  }
  writeRoundtableFile(worktree, RECORD, JSON.stringify({ head, files }));
  return files.map(({ path: p, how }) => ({ path: p, how }));
}

/** Did Roundtable note how this merge's files conflict? */
export function hasNoted(worktree: string, head: string): boolean {
  return readRecord(worktree, head) !== null;
}

/** The files the last merge here stopped on, also when it is committed by now. */
export function lastConflicts(worktree: string): string[] {
  try {
    const r = JSON.parse(fileText(worktree, `.roundtable/${RECORD}`)) as { files?: Kept[] };
    return (r.files ?? []).map((f) => f.path);
  } catch {
    return [];
  }
}

/** Does the seat's list of decisions name this file? */
function decided(text: string, file: string): boolean {
  return lines(text.replaceAll("\\", "/")).some((l) => {
    for (let at = l.indexOf(file); at >= 0; at = l.indexOf(file, at + 1)) {
      if (!/[\p{L}\p{N}_/.-]/u.test(l.charAt(at - 1)) && !/^[\p{L}\p{N}_/-]|^\.[\p{L}\p{N}]/u.test(l.slice(at + file.length))) return true;
    }
    return false;
  });
}

/**
 * What is left to settle in the open merge of `head`. A file without marker lines is
 * settled once it was added or removed in git, once it isn't what git left there, or
 * once DECIDED.md names it.
 */
export async function unsettled(worktree: string, head: string): Promise<Unsettled & { open: Conflict[] }> {
  const now = await unmerged(worktree);
  const record = readRecord(worktree, head);
  const open: Conflict[] = [];
  const undecided: string[] = [];
  const said = fileText(worktree, DECIDED);
  for (const [file, stages] of now) {
    const known = record?.find((f) => f.path === file);
    // Merged by somebody else (the seat itself): only what can't have held markers counts.
    const plain = isFiles(stages);
    const how = known ? known.how : plain && !(await isBinary(worktree, file)) ? null : describe(stages, "the other side");
    open.push({ path: file, how });
    if (how === null || (stages.size === 1 && stages.has("1"))) continue;
    if (decided(said, file) || (known && known.was !== (await fingerprint(worktree, file)))) continue;
    if (!known && (await touched(worktree, file, stages))) continue;
    undecided.push(file);
  }
  const markers = await filesWithMarkers(worktree, [...now.keys(), ...(record ?? []).map((f) => f.path)], ["HEAD", "MERGE_HEAD"]);
  return { markers, undecided: undecided.filter((f) => !markers.includes(f)), open };
}

async function isBinary(worktree: string, file: string): Promise<boolean> {
  return /^-\t-\t/.test((await git(["diff", "--numstat", `:2:${file}`, `:3:${file}`], { cwd: worktree })).stdout);
}

/** Is a file neither side's version anymore? */
async function touched(worktree: string, file: string, stages: Stages): Promise<boolean> {
  const at = await fingerprint(worktree, file);
  const link = /^link:([\s\S]*)$/.exec(at ?? "")?.[1];
  const here = at?.startsWith("folder:")
    ? at.slice("folder:".length)
    : link !== undefined
      ? createHash("sha1").update(`blob ${Buffer.byteLength(link)}\0${link}`).digest("hex")
      : (await git(["hash-object", "--", file], { cwd: worktree })).stdout.trim();
  return ![...stages].some(([s, v]) => s !== "1" && v.id === here);
}

/** "conflict markers are still in a.ts, and nobody decided which version of logo.png to keep", or null when all is settled. */
export function unsettledText(left: Unsettled): string | null {
  const list = (files: string[]) => `${files.slice(0, 10).join(", ")}${files.length > 10 ? `, and ${files.length - 10} more` : ""}`;
  const parts = [
    left.markers.length > 0 ? `conflict markers are still in ${list(left.markers)}` : "",
    left.undecided.length > 0 ? `nobody decided which version of ${list(left.undecided)} to keep` : "",
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(", and ") : null;
}
