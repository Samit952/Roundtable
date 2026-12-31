// Which programs did a command start, and those programs in turn? On Linux each carries
// a mark (RUN_MARK), but Windows and a Mac show nobody's marks, and there a program whose
// starter has ended no longer says whose it is. So the list is looked at again and again
// while the command runs, and who started whom is kept. What lives and ends between two
// looks is missed: then a program it left behind stays, since nothing is ended on a guess.
import { spawn, type ChildProcess } from "node:child_process";
import { POWERSHELL_ARGS, powershell } from "./ending.js";

/** How long between two looks. An AI works for hours, and mostly it is its own program that counts: the one behind a claude.cmd. */
export const LOOK_EVERY = { check: 2_000, seat: 10_000 };

/** One program of the command's, and between which moments its number was its own (ms since 1970). `startedAt`: null when no look saw it. */
export type Known = { pid: number; startedAt: number | null; from: number; to: number };
/** A program as a look sees it. */
export type Seen = { pid: number; parent: number; startedAt: number | null };

const isWin = process.platform === "win32";
/** Windows gives a start to the ms, and the same each time. `ps` gives whole seconds, on Linux now and then one more or less. */
const SAME = isWin ? 0 : 1000;
/** How much earlier than Roundtable's own note the first program may seem to start. */
export const EARLY = isWin ? 50 : 1500;

/** Is this very program one of them? Its number alone doesn't say so: another program may have it by now. */
export function isMember(known: readonly Known[], p: Seen): boolean {
  return p.startedAt !== null && known.some((k) => k.pid === p.pid && k.startedAt !== null && Math.abs(k.startedAt - (p.startedAt as number)) <= SAME);
}

/** Did one of them start this program? `above`: who has the number of its starter now, if anyone. */
export function startedByMember(known: readonly Known[], p: Seen, above: Seen | undefined): boolean {
  const at = p.startedAt;
  if (at === null) return false;
  // Whoever has the number and is older than the program is its starter.
  if (above && (above.startedAt ?? 0) <= at) return isMember(known, above);
  return known.some((k) => k.pid === p.parent && at >= k.from - (k.startedAt === null ? EARLY : SAME) && at <= k.to);
}

/** Keeps the family of the program `pid`, started between `from` and `by`, look by look. */
export class Family {
  /** startedAt is null for the first one until a look has seen it. */
  private readonly members: { pid: number; from: number; startedAt: number | null; to: number | null }[];

  constructor(
    pid: number,
    from: number,
    private readonly by: number,
  ) {
    this.members = [{ pid, from, startedAt: null, to: null }];
  }

  look(list: readonly Seen[], at: number): void {
    const byPid = new Map(list.map((p) => [p.pid, p]));
    for (const m of this.members) {
      if (m.to !== null) continue;
      const now = byPid.get(m.pid);
      if (!now) m.to = at;
      else if (now.startedAt === null) continue;
      else if (m.startedAt === null && now.startedAt >= m.from - EARLY && now.startedAt <= this.by + SAME) m.startedAt = now.startedAt;
      // Its number is another program's by now.
      else if (m.startedAt === null || Math.abs(now.startedAt - m.startedAt) > SAME) m.to = Math.min(at, now.startedAt);
    }
    for (let grew = true; grew; ) {
      grew = false;
      const known = this.known(at);
      for (const p of list) {
        if (p.startedAt === null || isMember(known, p) || !startedByMember(known, p, byPid.get(p.parent))) continue;
        this.members.push({ pid: p.pid, from: p.startedAt, startedAt: p.startedAt, to: null });
        grew = true;
      }
    }
  }

  known(at: number): Known[] {
    return this.members.map((m) => ({ pid: m.pid, startedAt: m.startedAt, from: m.startedAt ?? m.from, to: m.to ?? at }));
  }
}

// ---- Looking ----

/** One line per look: "number parent start;" for each program. Without command lines this is a light question. */
const loopWindows = (ms: number) => [
  "$ErrorActionPreference = 'SilentlyContinue'",
  "while ($true) {",
  "  $s = New-Object System.Text.StringBuilder",
  "  foreach ($p in Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,CreationDate) {",
  "    if ($p.CreationDate) { [void]$s.Append([string]$p.ProcessId + ' ' + $p.ParentProcessId + ' ' + ([DateTimeOffset]$p.CreationDate).ToUnixTimeMilliseconds() + ';') }",
  "  }",
  // Nobody reads this anymore: Roundtable is gone.
  "  try { [Console]::Out.WriteLine($s.ToString()) } catch { exit }",
  `  Start-Sleep -Milliseconds ${ms}`,
  "}",
].join("\n");

/** The same from `ps`, for a Mac. */
const loopPs = (ms: number) => `while :; do ps -A -o pid=,ppid=,lstart= | tr '\\n' ';'; echo; sleep ${ms / 1000}; done`;

/** One line of either loop. */
export function parseLook(line: string): Seen[] {
  return line.split(";").flatMap((one) => {
    const m = /^\s*(\d+)\s+(\d+)\s+(\S.*?)\s*$/.exec(one);
    if (!m) return [];
    const start = m[3] ?? "";
    const at = /^\d+$/.test(start) ? Number(start) : Date.parse(start);
    return [{ pid: Number(m[1]), parent: Number(m[2]), startedAt: Number.isNaN(at) ? null : at }];
  });
}

/**
 * Follows what the program `pid` starts, until the returned function is called: it gives
 * everything seen. `platform`: only for tests.
 */
export function watchFamily(pid: number | undefined, from: number, everyMs: number, platform: NodeJS.Platform = process.platform): () => Known[] {
  if (pid === undefined || platform === "linux") return () => [];
  const family = new Family(pid, from, Date.now());
  const never = () => family.known(Date.now());
  let loop: ChildProcess;
  try {
    loop =
      platform === "win32"
        ? spawn(powershell(), [...POWERSHELL_ARGS, "-EncodedCommand", Buffer.from(loopWindows(everyMs), "utf16le").toString("base64")], { stdio: ["ignore", "pipe", "ignore"], windowsHide: true })
        : spawn("/bin/sh", ["-c", loopPs(everyMs)], { stdio: ["ignore", "pipe", "ignore"], env: { ...process.env, LC_ALL: "C" } });
  } catch {
    // A company's rules can forbid PowerShell. The command itself goes on.
    return never;
  }
  loop.on("error", () => undefined);
  let rest = "";
  loop.stdout?.setEncoding("utf8").on("data", (d: string) => {
    const lines = (rest + d).split("\n");
    rest = lines.pop() ?? "";
    for (const line of lines) {
      const list = parseLook(line);
      if (list.length > 0) family.look(list, Date.now());
    }
  });
  return () => {
    loop.kill();
    return family.known(Date.now());
  };
}
