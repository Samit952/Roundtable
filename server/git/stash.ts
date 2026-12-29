// The stash is one list for the whole project: your own folder and every task
// share it. A seat's git doesn't run `git stash` (seats/git-env.ts), and this is
// the second look: when an entry left the list during a run and its content is in
// the task's copy, that work is probably yours, so it is not committed.
import { existsSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { git } from "./repo.js";

const NOTE = path.join(".roundtable", "stash.json");

type Entry = { sha: string; message: string };
/** Work from the stash that is in this copy: each file with the content it had when Roundtable noticed. */
type Taken = Entry & { files: Record<string, string | null>; back: boolean };
/** `before`: the list when the run started, and the commit it started from. */
type Note = { before: Entry[] | null; base: string | null; taken: Taken[] };

function read(worktree: string): Note {
  try {
    const n = JSON.parse(readFileSync(path.join(worktree, NOTE), "utf8")) as Partial<Note>;
    return { before: Array.isArray(n.before) ? n.before : null, base: n.base ?? null, taken: Array.isArray(n.taken) ? n.taken : [] };
  } catch {
    return { before: null, base: null, taken: [] };
  }
}

function save(worktree: string, note: Note, write: (worktree: string, name: string, content: string) => unknown): void {
  if (note.before || note.taken.length > 0) write(worktree, "stash.json", JSON.stringify(note));
  else rmSync(path.join(worktree, NOTE), { force: true });
}

async function lines(worktree: string, args: string[], sep = "\0"): Promise<string[]> {
  const r = await git(args, { cwd: worktree, timeoutMs: 60_000 });
  return r.code === 0 ? r.stdout.split(sep).filter((l) => l !== "") : [];
}

/** The stash list, read from its log so it works without the stash command. */
async function stashList(worktree: string): Promise<Entry[]> {
  const list = await lines(worktree, ["reflog", "show", "--format=%H %gs", "refs/stash", "--"], "\n");
  return list.map((l) => ({ sha: l.slice(0, 40), message: l.slice(41).trim() }));
}

/** What an entry holds: each path with its content's id, null for a deleted file. */
async function stashFiles(worktree: string, sha: string): Promise<Map<string, string | null>> {
  const files = new Map<string, string | null>();
  const parts = await lines(worktree, ["diff-tree", "-r", "-z", "--no-renames", `${sha}^1`, sha]);
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const id = parts[i]?.split(" ")[3] ?? "";
    files.set(parts[i + 1] as string, /^0+$/.test(id) ? null : id);
  }
  // Files git didn't know yet (stash -u) are in a third parent.
  for (const line of await lines(worktree, ["ls-tree", "-r", "-z", `${sha}^3`])) {
    const m = /^\d+ blob ([0-9a-f]+)\t([\s\S]+)$/.exec(line);
    if (m?.[1] && m[2]) files.set(m[2], m[1]);
  }
  return files;
}

async function contentId(worktree: string, file: string): Promise<string | null> {
  if (!existsSync(path.join(worktree, file))) return null;
  return (await lines(worktree, ["hash-object", "--", file], "\n"))[0] ?? null;
}

/** The lines of one version of a file, without blanks around them; none when there is no such file. */
async function lineSet(worktree: string, blob: string): Promise<Set<string>> {
  const r = await git(["cat-file", "blob", blob], { cwd: worktree, timeoutMs: 60_000, maxOutput: 5_000_000 });
  return new Set(r.code === 0 ? r.stdout.split("\n").map((l) => l.trim()).filter(Boolean) : []);
}

/**
 * Does this copy hold an entry's work? You can take an entry out of the stash yourself
 * while a seat changes the same files, so the same file name says nothing. It holds it when
 * a file has the entry's content, or most of the lines that the entry added to it.
 */
async function heldHere(worktree: string, sha: string, base: string | null, here: string[], held: Map<string, string | null>): Promise<boolean> {
  for (const file of here) {
    const want = held.get(file) ?? null;
    if ((await contentId(worktree, file)) === want) return true;
    if (want === null || !existsSync(path.join(worktree, file))) continue;
    const before = await lineSet(worktree, `${sha}^1:${file}`);
    const start = base ? await lineSet(worktree, `${base}:${file}`) : before;
    const added = [...(await lineSet(worktree, want))].filter((l) => !before.has(l) && !start.has(l));
    const now = new Set(readFileSync(path.join(worktree, file), "utf8").split("\n").map((l) => l.trim()));
    if (added.length > 0 && added.filter((l) => now.has(l)).length * 2 >= added.length) return true;
  }
  return false;
}

/** The files that differ from `base` in this copy, new ones too. */
async function changedHere(worktree: string, base: string | null): Promise<Set<string>> {
  return new Set([
    ...(base ? await lines(worktree, ["diff", "--name-only", "-z", "--no-renames", base]) : []),
    ...(await lines(worktree, ["ls-files", "--others", "--exclude-standard", "-z"])),
  ]);
}

/**
 * Runs a check command, which may take an entry out of the stash into this copy (a script
 * that ends with `git stash pop`). What it brought is taken out of the copy after the
 * check, so the entry goes back into the list first.
 */
export async function keepStash<T>(worktree: string, say: (text: string) => void, work: () => Promise<T>): Promise<T> {
  const before = await stashList(worktree);
  const base = (await lines(worktree, ["rev-parse", "HEAD"], "\n"))[0] ?? null;
  try {
    return await work();
  } finally {
    const now = new Set(before.length > 0 ? (await stashList(worktree)).map((e) => e.sha) : []);
    const gone = before.filter((e) => !now.has(e.sha)).reverse();
    const changed = gone.length > 0 ? await changedHere(worktree, base) : new Set<string>();
    for (const entry of gone) {
      const held = await stashFiles(worktree, entry.sha);
      if (!(await heldHere(worktree, entry.sha, base, [...held.keys()].filter((f) => changed.has(f)), held))) continue;
      const back = await git(["stash", "store", "-m", entry.message || "Put back by Roundtable", entry.sha], { cwd: worktree });
      say(`The check command took "${entry.message}" out of the project's git stash. ${back.code === 0 ? "Roundtable put it back." : `To get it back, run this in the project folder: git stash store -m "back from Roundtable" ${entry.sha}`}`);
    }
  }
}

/** Before a seat starts: remembers what is in the stash. A list left by a run that was cut off is kept. */
export async function noteStash(worktree: string, write: (worktree: string, name: string, content: string) => unknown): Promise<void> {
  const note = read(worktree);
  if (note.before) return;
  const before = await stashList(worktree);
  if (before.length === 0) return;
  save(worktree, { ...note, before, base: (await lines(worktree, ["rev-parse", "HEAD"], "\n"))[0] ?? null }, write);
}

/**
 * After a run, and before anything is committed: why this copy can't be committed
 * because it holds work from the stash, or null. An entry whose files are all here
 * unchanged goes back into the list; nothing else is touched.
 */
export async function stashProblem(worktree: string, write: (worktree: string, name: string, content: string) => unknown): Promise<string | null> {
  if (!existsSync(path.join(worktree, NOTE))) return null;
  const note = read(worktree);
  if (note.before) {
    const now = new Set((await stashList(worktree)).map((e) => e.sha));
    const gone = note.before.filter((e) => !now.has(e.sha));
    if (gone.length > 0) {
      const changed = await changedHere(worktree, note.base);
      for (const entry of gone) {
        const held = await stashFiles(worktree, entry.sha);
        const here = [...held.keys()].filter((f) => changed.has(f));
        if (here.length === 0 || !(await heldHere(worktree, entry.sha, note.base, here, held))) continue;
        const files: Record<string, string | null> = {};
        for (const f of here.slice(0, 50)) files[f] = await contentId(worktree, f);
        const same = here.length === held.size && here.length <= 50 && here.every((f) => files[f] === held.get(f));
        const back = same && (await git(["stash", "store", "-m", entry.message || "Put back by Roundtable", entry.sha], { cwd: worktree })).code === 0;
        note.taken.push({ ...entry, files, back });
      }
    }
    note.before = null;
  }
  const still: Taken[] = [];
  for (const t of note.taken) {
    for (const [file, id] of Object.entries(t.files)) {
      if ((await contentId(worktree, file)) === id) {
        still.push(t);
        break;
      }
    }
  }
  note.taken = still;
  save(worktree, note, write);
  if (still.length === 0) return null;
  return still.map(describe).join("\n");
}

function describe(t: Taken): string {
  const names = Object.keys(t.files);
  const list = names.slice(0, 10).join(", ") + (names.length > 10 ? `, and ${names.length - 10} more` : "");
  const back = t.back
    ? "Roundtable put the entry back in the stash list."
    : `To get it back, run this in the project folder: git stash store -m "back from Roundtable" ${t.sha}`;
  return `The entry "${t.message}" left the project's git stash while the seat worked, and its files changed in this copy: ${list}. That work belongs to someone else, so it isn't committed here. ${back} To go on, send feedback to undo those changes in this copy, or delete the task.`;
}
