import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { isSavedSeat, leftBehind, parsePs, parseWindows, type Proc } from "./processes.js";
import { hasYourWindow, isShared } from "./yours.js";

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

  it("leaves a terminal or editor you opened meanwhile alone, and the server in it", () => {
    const folder = "/data/worktrees/1/task-5";
    const vite = `/opt/node/bin/node ${folder}/node_modules/.bin/vite`;
    const list = [
      p(1, 0, -9_000_000, "/sbin/launchd"),
      // Opened while the AI worked: whoever opened it is gone, or is number 1.
      p(400, 1, 1_000, "/Applications/iTerm.app/Contents/MacOS/iTerm2"),
      p(401, 400, 1_100, "-zsh"),
      p(402, 401, 1_200, vite),
      p(410, 98, 1_000, `"C:\\Programs\\Code.exe" "${folder}"`),
      p(411, 410, 1_100, "powershell.exe -noexit"),
      p(412, 411, 1_200, vite),
      p(420, 97, 1_300, `"C:\\Program Files\\node\\Code.exe" --node ${folder}`),
      // The AI's.
      p(430, 96, 1_400, "bash -c npm run dev"),
      p(431, 430, 1_500, vite),
    ];
    expect(leftBehind(list, { pid: 100, from: T, to: T + 10_000, folder }).map((x) => x.pid)).toEqual([431]);
  });

  it("tells a browser or editor with a window from one a test drives", () => {
    for (const c of ["/usr/lib/firefox/firefox http://localhost:5173", "/opt/google/chrome/chrome", "/usr/lib/chromium/chromium --type=renderer", "/usr/share/code/code .", '"C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe" http://localhost:5173', "C:\\Windows\\explorer.exe .", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]) expect(hasYourWindow({ command: c }), c).toBe(true);
    for (const c of ["/pw/chrome-linux/chrome --headless=new --no-sandbox", "/pw/firefox -headless -juggler-pipe", "chrome --remote-debugging-port=0", "node vite", "/usr/bin/code-server.js", "python code", '"C:\\pw\\chrome.exe" --headless', null]) expect(hasYourWindow({ command: c }), String(c)).toBe(false);
    // Without quotes the folder's space cuts the command line's name short. The file says more.
    expect(hasYourWindow({ command: "C:\\Program Files\\Mozilla Firefox\\firefox.exe -url x", file: "C:\\Program Files\\Mozilla Firefox\\firefox.exe" })).toBe(true);
  });

  it("knows any Windows program with a window by its file, except the task's own", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "rt exe "));
    const exe = (name: string, subsystem: number) => {
      const b = Buffer.alloc(300);
      b.write("MZ", 0, "latin1");
      b.writeUInt32LE(128, 60);
      b.write("PE\0\0", 128, "latin1");
      b.writeUInt16LE(subsystem, 128 + 92);
      writeFileSync(path.join(dir, name), b);
      return path.join(dir, name);
    };
    const [app, server] = [exe("Chat.exe", 2), exe("server.exe", 3)];
    writeFileSync(path.join(dir, "short.exe"), "MZ");
    expect(hasYourWindow({ command: app, file: app }, "C:\\x")).toBe(true);
    expect(hasYourWindow({ command: `${app} --headless`, file: app })).toBe(false);
    for (const file of [server, path.join(dir, "short.exe"), path.join(dir, "gone.exe")]) expect(hasYourWindow({ command: file, file }), file).toBe(false);
    expect(hasYourWindow({ command: "x", file: "C:\\Data\\task-1\\dist\\App.exe" }, "c:\\data\\task-1")).toBe(false);
    rmSync(dir, { recursive: true, force: true });
  });

  it("knows the programs that every project shares", () => {
    for (const c of ["git.exe gc --auto", '"C:\\Program Files\\Docker\\Docker\\Docker Desktop.exe"', "com.docker.backend.exe", "/usr/bin/ssh-agent -s", "java.exe -cp x org.gradle.launcher.daemon.bootstrap.GradleDaemon 9.1", "adb -L tcp:5037 fork-server server", "dotnet.exe MSBuild.dll /nologo /nodemode:1 /nodeReuse:true", "\\??\\C:\\WINDOWS\\system32\\conhost.exe 0x4"]) expect(isShared({ command: c }), c).toBe(true);
    for (const c of ["node git.js", "docker.exe compose up", "java -jar app.jar", "gradle.bat run", null]) expect(isShared({ command: c }), String(c)).toBe(false);
  });

  it("finds a server whose starter was seen to belong to the command, but not a browser it opened", () => {
    // npm (110) and the test program (111) were seen while they ran, and are gone.
    const known = [{ pid: 110, startedAt: T + 200, from: T + 200, to: T + 9_000 }, { pid: 111, startedAt: T + 400, from: T + 400, to: T + 9_000 }];
    const list = [
      p(120, 111, 5_000, "node server.js"),
      p(121, 120, 5_100, "server-worker.exe"),
      p(122, 111, 5_200, `"C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe" http://localhost:3000`),
      p(123, 122, 5_300, `"C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe" --type=renderer`),
      p(124, 111, 5_400, "C:\\Git\\cmd\\git.exe maintenance run --auto"),
      // Started by whoever had that number later, and by somebody nobody saw.
      p(125, 111, 12_500, "node yours.js"),
      p(126, 95, 5_500, "node yours.js"),
    ];
    const o = { pid: 100, from: T, to: T + 20_000, folder: "C:\\x" };
    expect(leftBehind(list, { ...o, known }).map((x) => x.pid)).toEqual([120, 121]);
    expect(leftBehind(list, o)).toEqual([]);
  });

  it("leaves a program alone that got the number of one that was seen, and what it starts", () => {
    const known = [{ pid: 110, startedAt: T + 200, from: T + 200, to: T + 9_000 }, { pid: 111, startedAt: T + 400, from: T + 400, to: T + 20_000 }];
    const list = [
      // 110 and the command's own number belong to others since a while, still within what was noted.
      p(110, 60, 6_000, "node yours.js"),
      p(130, 110, 7_000, "node its-worker.js"),
      p(100, 60, 5_000, "node yours.js"),
      p(131, 100, 6_000, "node its-worker.js"),
      // From before that, so its starter was the one that was seen.
      p(132, 110, 3_000, "node server.js"),
      // 111 still runs, and what it started just now is its own too.
      p(111, 110, 400, "node runner.js"),
      p(133, 111, 20_500, "node server.js"),
      p(134, 111, 5_000, null),
    ];
    expect(leftBehind(list, { pid: 100, from: T, to: T + 20_000, folder: "C:\\x", known }).map((x) => x.pid)).toEqual([132, 111, 133]);
  });

  it("knows task-1 from task-12", () => {
    const list = [p(500, 99, 1_000, "node /data/worktrees/1/task-12/server.js"), p(501, 99, 1_000, 'node "/data/worktrees/1/task-1/server.js"'), p(502, 99, 1_000, "node x.js --root /data/worktrees/1/task-1")];
    expect(leftBehind(list, { pid: 100, from: T, to: T + 10_000, folder: "/data/worktrees/1/task-1" }).map((x) => x.pid)).toEqual([501, 502]);
  });
});
