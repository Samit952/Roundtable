// The last net under everything: an error nobody caught, in a timer or some background
// work, must not end the app and cut off every AI that works. One line says what happened.
import type { EventEmitter } from "node:events";
import { savingProblem } from "../db/saver.js";

type Proc = Pick<EventEmitter, "on">;

/**
 * Until `up()` says that Roundtable is running, such an error means that it can't
 * start: it is said in plain words, then `exit` is called.
 */
export function catchStrayErrors(up: () => boolean, exit: () => void, proc: Proc = process, say: (line: string) => void = (line) => console.error(line)): void {
  const caught = (err: unknown) => {
    const problem = savingProblem(err);
    const details = err instanceof Error ? (err.stack ?? err.message) : String(err);
    if (up()) return say(problem ?? `Something went wrong in the background. Roundtable goes on. Details: ${details}`);
    say(problem ? `${problem} Then start Roundtable again.` : details);
    exit();
  };
  proc.on("uncaughtException", caught);
  proc.on("unhandledRejection", caught);
}
