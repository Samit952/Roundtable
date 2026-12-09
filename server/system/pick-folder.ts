// "Choose a folder": the browser can't hand us a real path, so the server opens
// the native Windows folder dialog. The script is fixed text (no user input in
// it) and goes in as -EncodedCommand, which the execution policy doesn't block.
import path from "node:path";
import { runProgram } from "./which.js";

const SCRIPT = `
Add-Type -AssemblyName System.Windows.Forms
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$owner = New-Object System.Windows.Forms.Form
$owner.TopMost = $true
$owner.ShowInTaskbar = $false
$d = New-Object System.Windows.Forms.FolderBrowserDialog
$d.Description = 'Choose a folder for Roundtable'
$d.ShowNewFolderButton = $true
if ($d.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.Write($d.SelectedPath) }
$owner.Dispose()
`;

let open = false;

/** Opens the folder dialog. Resolves to the chosen path, or null if cancelled. */
export async function pickFolder(): Promise<string | null> {
  if (process.platform !== "win32") throw new Error("The folder dialog is Windows-only. Paste the path instead.");
  if (open) throw new Error("The folder dialog is already open. Look for it behind this window.");
  open = true;
  try {
    const ps = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    const encoded = Buffer.from(SCRIPT, "utf16le").toString("base64");
    const r = await runProgram(ps, ["-NoProfile", "-NonInteractive", "-STA", "-EncodedCommand", encoded], {
      timeoutMs: 10 * 60_000,
    });
    if (r.code !== 0) throw new Error(`The folder dialog failed to open${r.error ? `: ${r.error}` : ""}`);
    const chosen = r.stdout.trim();
    return chosen || null;
  } finally {
    open = false;
  }
}
