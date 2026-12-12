import path from "node:path";
import { serve } from "@hono/node-server";
import { AUTH_PATH, createApp } from "./app.js";
import { openDb } from "./db/index.js";
import { EventBus } from "./events.js";
import { RunManager } from "./runs/manager.js";
import { makeStarter } from "./runs/starter.js";
import { Chair } from "./chair/chair.js";
import { CheckLoop } from "./chair/check.js";
import { Dispatcher } from "./chair/dispatcher.js";
import { UsageService } from "./usage/service.js";
import { LimitService } from "./usage/limits.js";
import { ClaudeBridge } from "./usage/claude-bridge.js";
import { Notifier } from "./notify/notifier.js";
import { realGh } from "./git/github.js";
import { IssueSync } from "./git/issues.js";
import { dataDir, packageVersion, webDistDir } from "./paths.js";
import { allowedHosts, generateToken } from "./security.js";
import { openBrowser } from "./system/open-browser.js";
import { WakeDetector } from "./system/wake.js";
import { KeepAwake } from "./system/keep-awake.js";

// Environment:
//   ROUNDTABLE_PORT      port to listen on (default 4545)
//   ROUNDTABLE_TOKEN     session token; `npm run dev` passes the saved dev token. Unset (npm start): a fresh one per run
//   ROUNDTABLE_DEV=1     dev mode: Vite serves the page, so don't serve dist/web
//   ROUNDTABLE_NO_OPEN=1 don't open the browser
//   ROUNDTABLE_DATA_DIR  override %LOCALAPPDATA%\Roundtable

const HOST = "127.0.0.1"; // A14 rule 1: never listen on other interfaces.
const port = Number(process.env.ROUNDTABLE_PORT ?? 4545);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error(`ROUNDTABLE_PORT must be a port number, got "${process.env.ROUNDTABLE_PORT}"`);
}
const dev = process.env.ROUNDTABLE_DEV === "1";
const token = process.env.ROUNDTABLE_TOKEN || generateToken();

const dbFile = path.join(dataDir(), "roundtable.db");
const db = openDb(dbFile);
const bus = new EventBus();
const runs = new RunManager(db, bus, { dataDir: dataDir() });
// Runs cut off when Roundtable last stopped; picked back up once everything is wired (A13).
const interrupted = runs.recover();
// The check loop (A8): finished runs are checked, then pushed as PRs or sent back with feedback.
const checks = new CheckLoop(db, bus, runs, { dataDir: dataDir() });
const stuckChecks = checks.recover();
const bridge = new ClaudeBridge({ dataDir: dataDir() });
const usage = new UsageService(db, bus, { claudeStatusFile: bridge.usageFile });
void usage.refreshAgy(true);
// Usage limits (A10): a seat out of usage holds or moves its tasks, and alerts fire once per window.
const limits = new LimitService(db, bus, usage);
runs.setLimitHook((taskId, seat, text) => limits.runFailed(taskId, seat, text));
const starter = makeStarter(runs, checks, limits);
// Interrupted runs start again through the starter, so the usage limits still apply.
runs.setResumer((taskId, why) => {
  starter.start(taskId, undefined, { interrupted: why });
});
// Sleep and wake (A13): notice a wake, and keep the computer awake while seats work.
const wake = new WakeDetector();
wake.onWake((at, sleptMs) => {
  console.log(`The computer woke up after about ${Math.round(sleptMs / 60000)} min asleep. Checking the runs that were going.`);
  runs.noteWake(at);
});
const keepAwake = new KeepAwake(db, bus);
// Phone notifications (A11): task moves and usage alerts, each event can be turned off.
const notifier = new Notifier({ db, bus });
limits.onAlert((alert) => notifier.alert(alert));
// GitHub Issues sync (A12): best-effort, never blocks a task.
const issues = new IssueSync(db, bus, { gh: realGh(), dataDir: dataDir() });
checks.attach(starter);
checks.watch();
const chair = new Chair(db, bus, { dataDir: dataDir(), usage });
chair.recover();
// Starts queued tasks (approved plans, "@seat ...") once they are ready.
const dispatcher = new Dispatcher(db, starter, bus);

const app = createApp({
  token,
  hosts: allowedHosts(port),
  version: packageVersion,
  db,
  bus,
  runs,
  chair,
  checks,
  usage,
  limits,
  bridge,
  notifier,
  issues,
  keepAwake,
  webDist: dev ? undefined : webDistDir,
});

const server = serve({ fetch: app.fetch, hostname: HOST, port }, () => {
  const authUrl = `http://${HOST}:${port}${AUTH_PATH}?token=${token}`;
  console.log(`Roundtable ${packageVersion} on http://${HOST}:${port}`);
  console.log(`Database: ${dbFile}`);
  if (interrupted.length > 0) {
    const resumed = runs.resumeAfterRestart(interrupted);
    console.log(`${interrupted.length} run(s) were cut off when Roundtable last stopped. ${resumed} picked back up; the rest wait in Failed.`);
  }
  if (stuckChecks > 0) console.log(`${stuckChecks} task(s) were cut off while being checked. They wait in Needs you.`);
  notifier.start();
  wake.start();
  keepAwake.watch();
  issues.watch();
  void issues.syncAll();
  limits.tick();
  limits.watch();
  const started = dispatcher.tickAll();
  if (started > 0) console.log(`Started ${started} queued task(s).`);
  if (!dev) {
    console.log(`Open this link if the browser didn't open (it holds your session token):\n  ${authUrl}`);
    if (process.env.ROUNDTABLE_NO_OPEN !== "1") openBrowser(authUrl);
  }
});

server.on("error", (err: NodeJS.ErrnoException) => {
  if (err.code === "EADDRINUSE") {
    console.error(`Port ${port} is already in use. Is Roundtable already running? Set ROUNDTABLE_PORT to use another port.`);
  } else {
    console.error(err);
  }
  process.exit(1);
});

function shutdown(): void {
  dispatcher.stop();
  limits.stop();
  notifier.stop();
  wake.stop();
  keepAwake.stop();
  issues.stop();
  checks.shutdown();
  chair.shutdown();
  runs.shutdown();
  server.close();
  db.close();
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
