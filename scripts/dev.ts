// `npm run dev`: starts the API server (reloads on change) and the Vite dev
// server, then opens the browser once with the session token.
// The token is kept in <data dir>\dev-token and reused, so server reloads and
// dev restarts don't log an open tab out. `npm start` still makes a fresh one per run.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadDevToken } from "../server/dev-token.js";
import { dataDir } from "../server/paths.js";
import { TOKEN_HEADER } from "../server/security.js";
import { openBrowser } from "../server/system/open-browser.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const port = process.env.ROUNDTABLE_PORT ?? "4545";
const webPort = process.env.ROUNDTABLE_WEB_PORT ?? "5173";
const token = loadDevToken(dataDir());
const env = { ...process.env, ROUNDTABLE_PORT: port, ROUNDTABLE_WEB_PORT: webPort, ROUNDTABLE_TOKEN: token, ROUNDTABLE_DEV: "1" };

// Run the packages' JS entry points with node directly: no .cmd shims, no shell,
// and args as an array, so paths with spaces are safe.
const children: ChildProcess[] = [
  spawn(process.execPath, [path.join(root, "node_modules", "tsx", "dist", "cli.mjs"), "watch", "--clear-screen=false", "server/index.ts"], {
    cwd: root,
    env,
    stdio: "inherit",
  }),
  spawn(process.execPath, [path.join(root, "node_modules", "vite", "bin", "vite.js"), "--config", "web/vite.config.ts"], {
    cwd: root,
    env,
    stdio: "inherit",
  }),
];

let stopping = false;
function stopAll(code = 0): void {
  if (stopping) return;
  stopping = true;
  for (const child of children) {
    if (child.pid === undefined || child.exitCode !== null) continue;
    if (process.platform === "win32") {
      spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    } else {
      child.kill("SIGTERM");
    }
  }
  process.exit(code);
}
for (const child of children) child.on("exit", (code) => stopAll(code ?? 0));
process.on("SIGINT", () => stopAll(0));
process.on("SIGTERM", () => stopAll(0));

async function waitFor(url: string, headers: Record<string, string> = {}): Promise<boolean> {
  for (let i = 0; i < 120; i++) {
    try {
      const res = await fetch(url, { headers });
      if (res.ok) return true;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

const apiUp = await waitFor(`http://127.0.0.1:${port}/api/health`, { [TOKEN_HEADER]: token });
const webUp = await waitFor(`http://127.0.0.1:${webPort}/`);
const authUrl = `http://127.0.0.1:${webPort}/api/auth?token=${token}`;
if (apiUp && webUp) {
  console.log(`\nRoundtable dev is up. Open this link if the browser didn't open:\n  ${authUrl}\n`);
  if (process.env.ROUNDTABLE_NO_OPEN !== "1") openBrowser(authUrl);
} else {
  console.error("Roundtable dev: the server or Vite did not start in time.");
}
