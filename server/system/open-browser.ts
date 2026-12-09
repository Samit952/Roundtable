import { spawn } from "node:child_process";

/**
 * Opens a URL in the default browser without going through a shell, so nothing
 * in the URL is parsed by cmd.exe. Best effort: failures are only logged.
 */
export function openBrowser(url: string): void {
  const [cmd, args] =
    process.platform === "win32"
      ? ["rundll32.exe", ["url.dll,FileProtocolHandler", url]]
      : process.platform === "darwin"
        ? ["open", [url]]
        : ["xdg-open", [url]];
  try {
    const child = spawn(cmd, args, { stdio: "ignore", detached: true, windowsHide: true });
    child.on("error", (err) => console.warn(`Could not open the browser: ${err.message}`));
    child.unref();
  } catch (err) {
    console.warn(`Could not open the browser: ${(err as Error).message}`);
  }
}
