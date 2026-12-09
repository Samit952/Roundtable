import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The package root (the folder holding package.json). Found by walking up from
 * this file, so it works both from server/ (dev, tsx) and dist/server/ (built).
 */
function findPackageRoot(): string {
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (;;) {
    const pkg = path.join(dir, "package.json");
    if (existsSync(pkg)) {
      const json = JSON.parse(readFileSync(pkg, "utf8")) as { name?: string };
      if (json.name === "roundtable") return dir;
    }
    const parent = path.dirname(dir);
    if (parent === dir) throw new Error("Could not find the Roundtable package root");
    dir = parent;
  }
}

export const packageRoot = findPackageRoot();

export const packageVersion = (
  JSON.parse(readFileSync(path.join(packageRoot, "package.json"), "utf8")) as { version: string }
).version;

/** Plain SQL migrations live in the source tree; tsc does not copy them to dist. */
export const migrationsDir = path.join(packageRoot, "server", "db", "migrations");

/** The built web app (vite build output). */
export const webDistDir = path.join(packageRoot, "dist", "web");

/**
 * Where Roundtable keeps its database and worktrees: %LOCALAPPDATA%\Roundtable,
 * outside OneDrive and outside the repo. ROUNDTABLE_DATA_DIR overrides it (tests).
 */
export function dataDir(env: NodeJS.ProcessEnv = process.env): string {
  if (env.ROUNDTABLE_DATA_DIR) return path.resolve(env.ROUNDTABLE_DATA_DIR);
  const base = env.LOCALAPPDATA ?? path.join(homedir(), ".local", "share");
  return path.join(base, "Roundtable");
}
