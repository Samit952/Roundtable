// Programs that Roundtable leaves alone, whoever started them: the ones with a window,
// which may be the only one you have, with your own work in it, and the ones that
// programs share, which your own work may be using too.
import { closeSync, openSync, readSync } from "node:fs";
import type { Proc } from "./processes.js";

/** The name of a program: of its file, or else the first word of its command line without its folder. */
export function programName(p: Pick<Proc, "command" | "file">): string {
  const m = /^\s*(?:"([^"]+)"|(\S+))/.exec(p.command ?? "");
  return (p.file || (m?.[1] ?? m?.[2] ?? "")).split(/[\\/]/).pop() ?? "";
}

/** Browsers and editors. One that a dev server opened ("open": true) may be the only one you have, with your own tabs in it. */
const DESKTOP = /^(?:(?:google-)?chrome|chromium|brave|msedge|microsoft-edge|firefox|opera|vivaldi|epiphany|falkon|code|codium|cursor|windsurf|zed|subl|sublime_text|gedit|kate|idea|webstorm|pycharm|explorer|notepad|windowsterminal)(?:-[\w-]+|64)?(?:\.exe)?$/i;
/** On a Mac what has a window is an app, whatever its name. */
const MAC_APP = /^\s*"?\/[^"]*\.app\/Contents\/MacOS\//;
const NO_WINDOW = /\s(?:--?headless|--remote-debugging-|-juggler)/;

/** Is this file a Windows program made for windows, not for a terminal? It says so itself. */
export function madeForWindows(file: string): boolean {
  let fd: number | null = null;
  try {
    fd = openSync(file, "r");
    const start = Buffer.alloc(64);
    if (readSync(fd, start, 0, 64, 0) < 64 || start.toString("latin1", 0, 2) !== "MZ") return false;
    const head = Buffer.alloc(94);
    if (readSync(fd, head, 0, 94, start.readUInt32LE(60)) < 94 || head.toString("latin1", 0, 4) !== "PE\0\0") return false;
    return head.readUInt16LE(92) === 2;
  } catch {
    return false;
  } finally {
    if (fd !== null) closeSync(fd);
  }
}

/** `folder`: the task's own. An app in it is what the task makes, so its window isn't yours. */
export function hasYourWindow(p: Pick<Proc, "command" | "file">, folder?: string): boolean {
  if (NO_WINDOW.test(p.command ?? "")) return false;
  if (DESKTOP.test(programName(p)) || MAC_APP.test(p.command ?? "")) return true;
  if (!p.file || (folder && p.file.toLowerCase().startsWith(`${folder.toLowerCase()}\\`))) return false;
  return madeForWindows(p.file);
}

/** git's own upkeep ends by itself, and is better not cut off. The rest serve every project: Docker, keys, phones, and the helpers that build tools keep. conhost.exe ends with the program it shows. */
const SHARED = /^(?:git|conhost|openconsole|docker desktop|dockerd|com\.docker\.[\w-]+|wslservice|wslhost|wslrelay|ssh-agent|gpg-agent|adb|watchman|sccache|vbcscompiler)(?:\.exe)?$/i;
const SHARED_JOB = /GradleDaemon|KotlinCompileDaemon|VBCSCompiler\.dll|\/nodeReuse:true/i;

export function isShared(p: Pick<Proc, "command" | "file">): boolean {
  return SHARED.test(programName(p)) || SHARED_JOB.test(p.command ?? "");
}

/** The same names for PowerShell's -match. */
export const LEAVE_ALONE = `${DESKTOP.source}|${SHARED.source}`;
