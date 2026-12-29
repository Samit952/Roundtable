import { describe, expect, it } from "vitest";
import { isSavedSeat, leftBehind, parsePs, parseWindows, type Proc } from "./processes.js";

const T = 1_800_000_000_000;
const p = (pid: number, parent: number, at: number, command: string | null): Proc => ({ pid, parent, startedAt: T + at, command });

describe("the list of programs", () => {
  it("reads ps and Windows", () => {
    const [first, ...rest] = parsePs("  12    1 Tue Dec 29 09:48:01 2026 node server.js --port 1\n  13   12 Tue Dec 29 09:48:02 2026 [node] <defunct>\nnonsense\n");
    expect(first).toEqual({ pid: 12, parent: 1, startedAt: new Date(2026, 11, 29, 9, 48, 1).getTime(), command: "node server.js --port 1" });
    expect(rest).toEqual([]);
    expect(parseWindows('[{"pid":4,"parent":0,"startedAt":null,"command":null},{"pid":9,"parent":4,"startedAt":5,"command":"\\"C:\\\\a b\\\\node.exe\\" x"}]')).toEqual([
      { pid: 4, parent: 0, startedAt: null, command: null },
      { pid: 9, parent: 4, startedAt: 5, command: '"C:\\a b\\node.exe" x' },
    ]);
    expect(parseWindows('{"pid":9,"parent":4,"startedAt":5,"command":"x"}')).toHaveLength(1);
  });

  it("takes a process for the saved AI only by its start and its command line", () => {
    const cmd = 'cmd.exe /d /s /c ""C:\\npm\\claude.cmd" ^"-p^" ^"Read .roundtable/TASK.md and .roundtable/CONTEXT.md, then do the task.^""';
    expect(isSavedSeat(p(7, 1, 500, cmd), T)).toBe("yes");
    expect(isSavedSeat(p(7, 1, 3_600_000, cmd), T)).toBe("no");
    expect(isSavedSeat(p(7, 1, 500, "notepad.exe"), T)).toBe("no");
    expect(isSavedSeat(p(7, 1, 500, null), T)).toBe("unknown");
    expect(isSavedSeat({ pid: 7, parent: 1, startedAt: null, command: cmd }, T)).toBe("unknown");
    expect(isSavedSeat(undefined, T)).toBe("no");
  });

  it("finds what an AI left running, and nothing you started", () => {
    const folder = "C:\\Data\\worktrees\\1\\task-5";
    const list = [
      p(50, 1, -9_000_000, "explorer.exe"),
      p(60, 50, -100_000, "powershell.exe"),
      p(61, 60, -90_000, "node roundtable"),
      // The AI (100) is gone. 101 was its own child, 103 came through a shell that is gone too.
      p(101, 100, 2_000, "node server.js"),
      p(102, 101, 2_100, "esbuild --service"),
      p(103, 99, 3_000, `node "c:/data/worktrees/1/task-5/node_modules/vite/bin/vite.js"`),
      // Another AI works at the same time, with a server of its own.
      p(200, 61, 2_500, "cmd.exe /c claude"),
      p(201, 200, 2_600, `node C:\\Data\\worktrees\\1\\task-6\\x.js`),
      // Yours: a server from your terminal in the same folder, an editor whose starter is gone, something later.
      p(300, 60, 2_700, `node ${folder}\\server.js`),
      p(301, 98, 2_800, `"C:\\Programs\\Code.exe" ${folder}`),
      p(302, 97, 90_000, `node ${folder}\\server.js`),
      p(303, 96, 2_900, "node somewhere-else.js"),
    ];
    expect(leftBehind(list, { pid: 100, from: T, to: T + 10_000, folder }).map((x) => x.pid)).toEqual([101, 102, 103]);
  });
});
