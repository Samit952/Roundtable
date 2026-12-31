// The table's check command as you type it: one line that Windows runs in cmd (not in
// PowerShell) and other systems in sh. Used by the settings box and the server.

/** The line without what stands between double quotes, so signs inside a text don't count. */
const outsideQuotes = (line: string) => line.replace(/"[^"]*"/g, '""');

/** Why this line can't do what it says on Windows, in words for the settings box. Null = fine. */
export function checkCommandProblem(line: string, windows: boolean): string | null {
  if (!windows) return null;
  const bare = outsideQuotes(line);
  // cmd hands everything after ";" to the first program as extra words, so the rest never runs. "set PATH=a;b" is fine.
  if (/;(?=\s|$)|\s;/.test(bare)) return "The check command runs in cmd, where ; doesn't join commands. Write && between them.";
  // cmd opens a .ps1 with the program Windows has set for it, usually an editor.
  const script = bare.split(/&&|\|\||[&|]/).some((part) => /^\s*(?:call\s+)?[^\s"]+\.ps1(?=\s|$)/i.test(part)) || /(?:^|[&|])\s*"[^"]*\.ps1"/i.test(line);
  if (script) return "cmd can't run a .ps1 file by itself. Write powershell -ExecutionPolicy Bypass -File in front of it.";
  return null;
}
