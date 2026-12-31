// Git settings and hooks belong to the project, not to one copy of it: `git config`
// in a task's folder also changes your own folder. Roundtable can't keep an AI, or a
// package's setup script, from doing that, so it looks before and after and tells you.
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { redactSecrets } from "../secrets.js";
import { git } from "./repo.js";

/** Each setting with its values, and each hook ("hook pre-commit") with what is in it. */
export type SharedSettings = Map<string, string[]>;

/** Git writes these by itself, and none of them changes how your own folder works. */
const OWN = /^(?:branch|submodule|lfs|gc|maintenance|extensions)\./;

export async function sharedSettings(worktree: string): Promise<SharedSettings> {
  const out: SharedSettings = new Map();
  const r = await git(["config", "--local", "--list", "-z"], { cwd: worktree });
  for (const entry of r.stdout.split("\0").filter(Boolean)) {
    const at = entry.indexOf("\n");
    const name = at < 0 ? entry : entry.slice(0, at);
    out.set(name, [...(out.get(name) ?? []), at < 0 ? "true" : entry.slice(at + 1)]);
  }
  const common = await git(["rev-parse", "--git-common-dir"], { cwd: worktree });
  try {
    const hooks = path.join(path.resolve(worktree, common.stdout.trim()), "hooks");
    for (const f of readdirSync(hooks, { withFileTypes: true })) {
      if (f.isFile() && !f.name.endsWith(".sample")) out.set(`hook ${f.name}`, [createHash("sha256").update(readFileSync(path.join(hooks, f.name))).digest("hex")]);
    }
  } catch {
    // no hooks folder
  }
  return out;
}

/** What is different, one line each, with the command that puts it back where one line can. */
export function settingsChanges(before: SharedSettings, after: SharedSettings): string[] {
  const show = (values: string[]) => redactSecrets(values.map((v) => `"${v.slice(0, 200)}"`).join(", "));
  const lines: string[] = [];
  for (const name of new Set([...after.keys(), ...before.keys()])) {
    const [was, is] = [before.get(name), after.get(name)];
    if (OWN.test(name) || JSON.stringify(was) === JSON.stringify(is)) continue;
    if (name.startsWith("hook ")) {
      lines.push(`the ${name} ${!was ? "is new" : is ? "changed" : "is gone"}`);
      continue;
    }
    const old = was?.length === 1 && was[0] !== undefined && /^[^"`$\r\n]{1,200}$/.test(was[0]) && redactSecrets(was[0]) === was[0] ? was[0] : null;
    const undo = !was ? `git config ${(is?.length ?? 0) > 1 ? "--unset-all" : "--unset"} ${name}` : old !== null && (is?.length ?? 0) < 2 ? `git config ${name} "${old}"` : null;
    lines.push(`${name} ${is ? `is now ${show(is)}` : "is gone"} (${was ? `it was ${show(was)}` : "it wasn't set"})${undo ? `. Undo: ${undo}` : ""}`);
  }
  return lines;
}

/** Runs a step in a task's folder, and says when it changed settings your own folder uses too. */
export async function watchSettings<T>(worktree: string, who: string, say: (text: string) => void, step: () => Promise<T>): Promise<T> {
  const before = await sharedSettings(worktree);
  const result = await step();
  const changes = settingsChanges(before, await sharedSettings(worktree));
  if (changes.length > 0) say(`${who} changed git settings that your own project folder uses too: ${changes.slice(0, 10).join("; ")}. If you don't want that, undo it in the project folder.`);
  return result;
}
