// Where a program's own installer puts it. Claude Code's and Antigravity's installers
// don't always add that folder to the PATH (Claude Code's only prints how to), so a
// program that isn't on the PATH is looked for there and started from there.
import path from "node:path";
import { firstExisting, freshEnv, which } from "../system/which.js";

export function usualPlaces(name: "claude" | "agy", env: NodeJS.ProcessEnv, platform: NodeJS.Platform = process.platform): (string | undefined)[] {
  if (platform === "win32") {
    // Windows keeps the names in any case.
    const get = (key: string) => Object.entries(env).find(([k]) => k.toUpperCase() === key)?.[1];
    const [home, local] = [get("USERPROFILE"), get("LOCALAPPDATA")];
    const own = home && path.win32.join(home, ".local", "bin", `${name}.exe`);
    return name === "agy" ? [local && path.win32.join(local, "agy", "bin", "agy.exe"), own] : [own];
  }
  return [env.HOME && path.posix.join(env.HOME, ".local", "bin", name)];
}

/** The program on the PATH, else where its installer puts it. Null when it isn't there either. */
export function findInstalled(name: "claude" | "agy"): string | null {
  const env = freshEnv();
  return which(name, env) ?? firstExisting(usualPlaces(name, env));
}
