// The installs and check commands going right now, in a small file. When Roundtable itself is
// killed, what they started can go on, and the check that starts again would run beside it:
// two installs in one folder, two test servers on one port.
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { uptime } from "node:os";
import path from "node:path";
import { endLeftRunningNow } from "../system/processes.js";

/** `mark`: what its programs carry in RUN_MARK. */
export type GoingProgram = { pid: number; from: number; folder: string; mark: string };
/** Notes a program that has just started. The answer is called once it has ended. */
export type NoteGoing = (p: GoingProgram) => () => void;

/** A child that names the first program as its parent has to be this young: later, the number may be another program's. */
const OWN_MS = 60_000;

export class Going {
  private readonly now = new Set<GoingProgram>();
  private readonly file: string;

  constructor(dataDir: string) {
    this.file = path.join(dataDir, "checks-going.json");
  }

  readonly note: NoteGoing = (p) => {
    this.now.add(p);
    this.save();
    return () => {
      this.now.delete(p);
      this.save();
    };
  };

  /** On startup: ends what an earlier Roundtable left going. */
  endOld(end = endLeftRunningNow): void {
    const started = Date.now() - uptime() * 1000;
    const old = this.read().filter((p) => p.from > started);
    rmSync(this.file, { force: true });
    end(old.map(({ pid, from, folder, mark }) => ({ pid: -1, from, to: Date.now(), folder, mark, known: [{ pid, startedAt: from, from, to: from + OWN_MS }] })));
  }

  private read(): GoingProgram[] {
    try {
      return JSON.parse(readFileSync(this.file, "utf8")) as GoingProgram[];
    } catch {
      return [];
    }
  }

  /** Only a help for after a crash, so a full disk is no reason to stop a check. */
  private save(): void {
    try {
      if (this.now.size === 0) rmSync(this.file, { force: true });
      else writeFileSync(this.file, JSON.stringify([...this.now]));
    } catch {
      // The check goes on without it.
    }
  }
}
