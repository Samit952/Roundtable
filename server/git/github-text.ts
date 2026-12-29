// Words going to GitHub (pull requests, issues, commit messages). Roundtable numbers
// its tasks #1, #2, #3 and people write "@claude", but GitHub reads "fix #2" as "close
// issue 2 on merge" and "@name" as a call to that person. So the text stays as it reads,
// and stops being a link.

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

/** A commit message. Terminals print a zero-width space as a code, so a normal one goes in. */
export function commitText(text: string): string {
  return text
    .replace(/(^|[^\w&])#(?=\d+\b)/g, "$1# ")
    .replace(/\b(GH)-(?=\d)/gi, "$1 ")
    .replace(/(^|[^\w@/.+-])@(?=[a-z\d])/gi, "$1");
}
