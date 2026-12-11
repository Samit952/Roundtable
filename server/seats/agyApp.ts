// The Antigravity app seat (A5): hands-on. Roundtable makes the task's folder,
// opens it in the app, and watches the rt/ branch for the user's commits.
import type { ChildProcess } from "node:child_process";
import type { OpenAppResponse } from "../../shared/types.js";
import { firstExisting, freshEnv, spawnProgram, which } from "../system/which.js";
import { antigravityAppCandidates } from "./detect.js";

/** The app's program, or null when it isn't installed (it has no launcher on PATH: PLAN.md Part D Q4). */
export function findAntigravityApp(env: NodeJS.ProcessEnv = freshEnv()): string | null {
  return firstExisting(antigravityAppCandidates(env)) ?? which("antigravity", env);
}

export type OpenOptions = {
  find?: () => string | null;
  /** Starts the app. Tests swap in a fake. */
  launch?: (file: string, args: string[]) => ChildProcess;
};

function launchDetached(file: string, args: string[]): ChildProcess {
  const child = spawnProgram(file, args, { detached: true, stdio: "ignore", windowsHide: false });
  child.unref();
  return child;
}

/**
 * Opens a folder in the Antigravity app. The folder is the only argument, so
 * there is no task text on a command line (A15). When the app can't be found
 * or won't start, the answer carries the path so the page can copy it.
 */
export function openInAntigravity(folder: string, opts: OpenOptions = {}): Promise<OpenAppResponse> {
  const file = (opts.find ?? findAntigravityApp)();
  if (!file) {
    return Promise.resolve({
      opened: false,
      path: folder,
      message: "Roundtable can't find the Antigravity app. Open the app yourself, then choose File > Open Folder and paste the folder path.",
    });
  }
  return new Promise((resolve) => {
    let child: ChildProcess;
    try {
      child = (opts.launch ?? launchDetached)(file, [folder]);
    } catch (err) {
      resolve({ opened: false, path: folder, message: `The Antigravity app wouldn't start (${(err as Error).message}). Open the folder in it yourself.` });
      return;
    }
    child.once("error", (err) => {
      resolve({ opened: false, path: folder, message: `The Antigravity app wouldn't start (${err.message}). Open the folder in it yourself.` });
    });
    child.once("spawn", () => {
      resolve({ opened: true, path: folder, message: "Asked the Antigravity app to open the folder. If it shows something else, use Copy folder path and open it from the app." });
    });
  });
}

/** What the watcher remembers about a hands-on run between looks. */
export type QuietState = { head: string; since: number };

/**
 * The "commits appear and stay quiet" rule (A5, Step 7): the run is over once
 * the branch's newest commit hasn't changed for `quietMs`. Pure, so it is
 * tested without waiting. After a restart there is no state, so the clock
 * starts again from the first look.
 */
export function quietStep(prev: QuietState | undefined, head: string, now: number, quietMs: number): { next: QuietState; done: boolean } {
  if (!prev || prev.head !== head) return { next: { head, since: now }, done: false };
  return { next: prev, done: now - prev.since >= quietMs };
}
