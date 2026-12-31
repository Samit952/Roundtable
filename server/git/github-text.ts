// Words going to GitHub (pull requests, issues, commit messages). Roundtable numbers
// its tasks #1, #2, #3 and people write "@claude", but GitHub reads "fix #2" as "close
// issue 2 on merge" and "@name" as a call to that person. So the text stays as it reads,
// and stops being a link.
import { homedir } from "node:os";

/** A zero-width space: nothing to see, and GitHub no longer takes the sign and the name for one word. */
const GAP = "\u200b";
/** Code between backticks or fences. GitHub links nothing in there, and it has to stay exact to be copied. */
const CODE = /(^|\n)([ \t]*)(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:\n[ \t]*\3[^\n]*(?=\n|$)|$)|(`+)(?!`)[\s\S]*?[^`]\4(?!`)/g;

function plain(text: string): string {
  return text
    .replace(/(^|[^\w&])#(?=\d+\b)/g, `$1#${GAP}`)
    .replace(/\b(GH-)(?=\d)/gi, `$1${GAP}`)
    .replace(/(^|[^\w@/.+-])@(?=[a-z\d])/gi, `$1@${GAP}`);
}

/** Markdown for a pull request or an issue: no "#2" or "@name" in it links, closes or notifies. */
export function githubText(text: string): string {
  let out = "";
  let at = 0;
  for (const m of text.matchAll(CODE)) {
    out += plain(text.slice(at, m.index)) + m[0];
    at = m.index + m[0].length;
  }
  return out + plain(text.slice(at));
}

/** One folder in every way a program writes it: "C:\\a b", "C:/a b", "/c/a b" (Git Bash), "file:///C:/a%20b". Null for the top of a drive. */
function folderPattern(folder: string): string | null {
  const [top = "", ...names] = folder.replace(/[\\/]+$/, "").split(/[\\/]+/);
  if (names.length === 0) return null;
  const exact = (text: string) => text.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&");
  const drive = /^[a-z]:$/i.test(top) ? top.charAt(0) : null;
  const start = drive ? `(?:(?:file:\\/\\/)?\\/?${drive}:|\\/${drive})` : `(?:file:\\/\\/)?${exact(top)}`;
  return `(?<![\\p{L}\\p{N}_.~%-])${[start, ...names.map((n) => `(?:${exact(n)}|${exact(encodeURI(n))})`)].join("[\\\\/]+")}(?![\\p{L}\\p{N}_-]|\\.[\\p{L}\\p{N}])`;
}

/**
 * Text for GitHub without the places on this computer: AIs like to name files by their
 * whole path, and that holds your name. In one of `folders` (the task's copy, the project)
 * only the path inside it stays; anywhere else in your home folder starts with "~".
 */
export function withoutOwnFolders(text: string, folders: (string | null)[] = [], home = homedir()): string {
  let out = text;
  const swap = (folder: string, tail: string, by: (m: string) => string) => {
    const pattern = folderPattern(folder);
    if (pattern) out = out.replace(new RegExp(pattern + tail, /^[a-z]:/i.test(folder) ? "giu" : "gu"), by);
  };
  for (const f of folders.filter((x) => x !== null).sort((a, b) => b.length - a.length)) swap(f, "(?:[\\\\/]+(?=[^\\s\\\\/`\"')\\]]))?", (m) => (/[\\/]$/.test(m) ? "" : "."));
  swap(home, "", () => "~");
  return out;
}

/** A commit message. Terminals print a zero-width space as a code, so a normal one goes in. */
export function commitText(text: string): string {
  return text
    .replace(/(^|[^\w&])#(?=\d+\b)/g, "$1# ")
    .replace(/\b(GH)-(?=\d)/gi, "$1 ")
    .replace(/(^|[^\w@/.+-])@(?=[a-z\d])/gi, "$1");
}
