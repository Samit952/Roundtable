// Packages before the check command (A8, A12). A task's folder starts without
// node_modules, so Roundtable installs what the project's lock files name: at the top
// and in every subfolder with a lock file of its own, with the tool the lock file
// belongs to. A good install leaves a mark, and the same packages aren't installed twice.
import { createHash, randomUUID } from "node:crypto";
import { existsSync, lstatSync, readFileSync, rmSync, unlinkSync } from "node:fs";
import { rm } from "node:fs/promises";
import path from "node:path";
import { git } from "../git/repo.js";
import { RT_DIR, writeRoundtableFile } from "../git/worktrees.js";
import { redactSecrets } from "../secrets.js";
import { RUN_MARK } from "../system/processes.js";
import { freshEnv, runProgram, which } from "../system/which.js";
import { MAX_CHECK_OUTPUT, tailOf } from "./check-command.js";
import type { NoteGoing } from "./going.js";

type Tool = "npm" | "pnpm" | "yarn" | "bun";
const LOCKS: Record<string, Tool> = { "package-lock.json": "npm", "npm-shrinkwrap.json": "npm", "pnpm-lock.yaml": "pnpm", "yarn.lock": "yarn", "bun.lock": "bun", "bun.lockb": "bun" };
/** Other files that decide what an install does. */
const SETTINGS = [".npmrc", ".yarnrc", ".yarnrc.yml", "pnpm-workspace.yaml", ".pnpmfile.cjs"];
/** The parts of a package.json an install reads; a changed test script needs no new install. */
const PACKAGE_FIELDS = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies", "peerDependenciesMeta", "overrides", "resolutions", "pnpm", "workspaces", "packageManager", "trustedDependencies", "dependenciesMeta", "bundledDependencies", "allowScripts"];
const PACKAGE_SCRIPTS = ["preinstall", "install", "postinstall", "prepublish", "preprepare", "prepare", "postprepare"];
/** Projects that tests, examples and templates carry with them. */
const NOT_THE_APP = /^(node_modules|vendor|third[-_]party|fixtures?|__fixtures__|__tests__|tests?|e2e|examples?|samples?|templates?|\..*)$/i;
const MAX_FOLDERS = 10;
const MARKS = "installed.json";
/** Problems with the way to the packages, not with the packages a project names. */
const NO_WAY_THERE = /ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ECONNRESET|ECONNREFUSED|ENETUNREACH|EHOSTUNREACH|ERR_SOCKET_TIMEOUT|FETCH_ERROR|CERT_|SELF_SIGNED|\bE40[13]\b|ENOSPC|EACCES|EPERM|EBUSY|network (?:request|connectivity|error|timeout)/i;

export type Install = { dir: string; tool: Tool; args: string[]; command: string; files: string[]; hash: string };

function read(file: string): string | null {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return null;
  }
}

function json(text: string | null): Record<string, unknown> {
  try {
    const v = JSON.parse(text ?? "") as unknown;
    return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** What an install takes from a package.json. */
function packageParts(text: string | null): string {
  const p = json(text);
  if (Object.keys(p).length === 0) return text ?? "";
  const scripts = (p.scripts ?? {}) as Record<string, unknown>;
  return JSON.stringify([PACKAGE_FIELDS.map((k) => p[k] ?? null), PACKAGE_SCRIPTS.map((k) => scripts[k] ?? null)]);
}

/** The tool for a folder: the one package.json names, else the one its lock file belongs to, else npm. */
function toolFor(folder: string, locks: string[]): { tool: Tool; lock: string | null; args: string[] } {
  const named = /^(npm|pnpm|yarn|bun)@(\d+)?/.exec(String(json(read(path.join(folder, "package.json"))).packageManager ?? ""));
  const tool = (named?.[1] as Tool | undefined) ?? (locks[0] ? (LOCKS[locks[0]] as Tool) : "npm");
  const lock = locks.find((l) => LOCKS[l] === tool) ?? null;
  switch (tool) {
    case "npm":
      return { tool, lock, args: [lock ? "ci" : "install", "--no-audit", "--no-fund"] };
    case "pnpm":
      // Without a terminal, pnpm stops instead of asking whether it may replace node_modules.
      return { tool, lock, args: ["install", lock ? "--frozen-lockfile" : "--no-frozen-lockfile", "--config.confirmModulesPurge=false"] };
    case "bun":
      return { tool, lock, args: ["install", ...(lock ? ["--frozen-lockfile"] : [])] };
    case "yarn": {
      const newer = named?.[2] ? Number(named[2]) > 1 : existsSync(path.join(folder, ".yarnrc.yml")) || /^__metadata:/m.test(read(path.join(folder, "yarn.lock"))?.slice(0, 2000) ?? "");
      return { tool, lock, args: newer ? ["install", lock ? "--immutable" : "--no-immutable"] : ["install", "--non-interactive", ...(lock ? ["--frozen-lockfile"] : [])] };
    }
  }
}

/** Every install the project needs, the top folder first. Only files git knows count. */
export async function installsFor(worktree: string): Promise<Install[]> {
  const names = ["package.json", ...Object.keys(LOCKS)];
  const r = await git(["ls-files", "-z", "--", ...names.flatMap((n) => [n, `:(glob)**/${n}`])], { cwd: worktree, timeoutMs: 60_000, maxOutput: 16_000_000 });
  const known = r.stdout.split("\0").filter((f) => f && existsSync(path.join(worktree, f)));
  const at = (f: string) => (f.includes("/") ? f.slice(0, f.lastIndexOf("/")) : "");
  const packages = new Set(known.filter((f) => f.endsWith("package.json")).map(at));
  const locks = new Map<string, string[]>();
  for (const n of Object.keys(LOCKS)) for (const f of known) if (f === n || f.endsWith(`/${n}`)) locks.set(at(f), [...(locks.get(at(f)) ?? []), n]);

  let dirs = [...packages].filter((d) => d && locks.has(d) && !d.split("/").some((p) => NOT_THE_APP.test(p)));
  // An app in a subfolder without a lock file, like one at the top without one.
  if (dirs.length === 0 && !packages.has("")) dirs = [...packages].filter((d) => !d.includes("/") && !NOT_THE_APP.test(d));
  dirs.sort((a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b));
  if (packages.has("")) dirs.unshift("");

  return dirs.slice(0, MAX_FOLDERS).map((dir) => {
    const folder = path.join(worktree, dir);
    const { tool, lock, args } = toolFor(folder, locks.get(dir) ?? []);
    // The packages of a monorepo are installed from its top.
    const inside = [...packages].filter((d) => d !== dir && (dir === "" || d.startsWith(`${dir}/`)) && !dirs.includes(d)).sort();
    const own = ["package.json", ...(lock ? [lock] : [])].map((n) => (dir ? `${dir}/${n}` : n));
    const hash = createHash("sha256").update([tool, ...args].join(" "));
    for (const d of [dir, ...inside]) hash.update(`\0${d}\0${packageParts(read(path.join(worktree, d, "package.json")))}`);
    for (const n of [...(lock ? [lock] : []), ...SETTINGS]) hash.update(`\0${n}\0${read(path.join(folder, n)) ?? ""}`);
    return { dir, tool, args, command: `${tool} ${args[0]}${dir ? ` in ${dir}` : ""}`, files: [...own, ...inside.map((d) => `${d}/package.json`)], hash: hash.digest("hex") };
  });
}

type Marks = Record<string, { hash: string; modules: boolean }>;
const readMarks = (worktree: string): Marks => json(read(path.join(worktree, RT_DIR, MARKS))) as Marks;

export type InstallProblem = {
  command: string;
  output: string;
  /** The files that say what to install. A change in one of these may be the cause. */
  files: string[];
  /** Nothing in the project can fix it: no internet, no such tool, no room, out of time. */
  outside: boolean;
};

export type InstallResult = {
  /** The commands that ran well. */
  ran: string[];
  /** The install the check can't do without failed. */
  failed: InstallProblem | null;
  /** Installs in subfolders that failed beside a good one at the top. */
  skipped: InstallProblem[];
};

/** What an install made was taken out of the folder, so the next check has to install again. Lock files don't matter: only an install reads those. */
export function forgetInstalls(worktree: string, made: string[], gone: string[]): void {
  const all = new Set(made.filter((f) => !(path.posix.basename(f) in LOCKS)));
  if (all.size > 0 && gone.some((g) => all.has(g) || [...all].some((f) => f.startsWith(`${g}/`)))) rmSync(path.join(worktree, RT_DIR, MARKS), { force: true });
}

/** Installs what is missing or has changed since the last install in this folder. */
export async function installPackages(worktree: string, o: { timeoutMs: number; signal?: AbortSignal; going?: NoteGoing }): Promise<InstallResult> {
  const installs = await installsFor(worktree);
  const result: InstallResult = { ran: [], failed: null, skipped: [] };
  for (const i of installs) {
    if (o.signal?.aborted) return result;
    const modules = path.join(worktree, i.dir, "node_modules");
    const marks = readMarks(worktree);
    // A link to packages somewhere else, probably your own: an install would empty that folder.
    const link = lstatSync(modules, { throwIfNoEntry: false })?.isSymbolicLink() === true;
    const had = !link && existsSync(modules);
    const mark = marks[i.dir];
    if (mark?.hash === i.hash && (had || !mark.modules)) continue;
    // A project that keeps its packages in git has them already.
    if ((had || link) && (await git(["ls-tree", "-z", "--name-only", "HEAD", "--", i.dir ? `${i.dir}/node_modules` : "node_modules"], { cwd: worktree })).stdout) continue;
    if (link) unlinkSync(modules);
    // The mark goes first: an install that is cut off must not count.
    const save = (m: Marks) => writeRoundtableFile(worktree, MARKS, JSON.stringify(m));
    if (mark) save(Object.fromEntries(Object.entries(marks).filter(([d]) => d !== i.dir)));

    const problem = await run(worktree, i, o);
    if (!problem && !o.signal?.aborted) {
      save({ ...readMarks(worktree), [i.dir]: { hash: i.hash, modules: existsSync(modules) } });
      result.ran.push(i.command);
      continue;
    }
    // Half a node_modules looks like a whole one to everything that runs next. "npm ci" empties it first.
    if (!had || i.args[0] === "ci") await rm(modules, { recursive: true, force: true, maxRetries: 3 });
    if (o.signal?.aborted || !problem) return result;
    if (i.dir && installs[0]?.dir === "") result.skipped.push(problem);
    else return { ...result, failed: problem };
  }
  return result;
}

async function run(worktree: string, i: Install, o: { timeoutMs: number; signal?: AbortSignal; going?: NoteGoing }): Promise<InstallProblem | null> {
  const program = which(i.tool);
  if (!program) {
    const how = i.tool === "npm" ? "npm isn't installed, or Roundtable can't find it." : `This project uses ${i.tool}, and Roundtable can't find it on this computer. Install ${i.tool}, then check again.`;
    return { command: i.command, output: how, files: i.files, outside: true };
  }
  const mark = `install ${randomUUID()}`;
  const once = async () => {
    let gone: (() => void) | undefined;
    const onStart = (pid: number) => (gone = o.going?.({ pid, from: Date.now(), folder: worktree, mark }));
    try {
      return await runProgram(program, i.args, { cwd: path.join(worktree, i.dir), env: freshEnv({ [RUN_MARK]: mark }), timeoutMs: o.timeoutMs, maxOutput: MAX_CHECK_OUTPUT * 40, onlyEnd: true, endLeftovers: true, onStart, ...(o.signal ? { signal: o.signal } : {}) });
    } finally {
      gone?.();
    }
  };
  let r = await once();
  // The downloads were cut off by a sleep.
  if ((r.code !== 0 || r.timedOut) && r.slept && !o.signal?.aborted) r = await once();
  if (r.code === 0 && !r.timedOut) return null;
  const said = `${r.stdout}${r.error ? `\n${r.error}` : ""}`;
  const late = r.timedOut && !o.signal?.aborted ? `\n[Stopped after ${Math.round(o.timeoutMs / 60_000)} minutes.]` : "";
  return { command: i.command, output: tailOf(redactSecrets(said + late), r.dropped), files: i.files, outside: r.timedOut || r.error !== undefined || NO_WAY_THERE.test(said) };
}
