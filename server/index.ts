import path from "node:path";
import { serve } from "@hono/node-server";
import { AUTH_PATH, createApp } from "./app.js";
import { openDb } from "./db/index.js";
import { NewerDatabase } from "./db/migrate.js";
import { countTaskFolders } from "./db/tasks.js";
import { EventBus } from "./events.js";
import { RunManager } from "./runs/manager.js";
import { makeStarter } from "./runs/starter.js";
import { Chair } from "./chair/chair.js";
import { CheckLoop } from "./chair/check.js";
import { Dispatcher } from "./chair/dispatcher.js";
import { detectOne } from "./seats/detect.js";
import { SetupWatch } from "./seats/setup.js";
import { UsageService } from "./usage/service.js";
import { LimitService } from "./usage/limits.js";
import { ClaudeBridge } from "./usage/claude-bridge.js";
import { Notifier } from "./notify/notifier.js";
import { listTables } from "./db/tables.js";
import { refreshGithubRepo } from "./git/address.js";
import { realGh } from "./git/github.js";
import { IssueSync } from "./git/issues.js";
import { cleanOldTitles } from "./git/clean-titles.js";
import { dataDir, packageVersion, webDistDir } from "./paths.js";
import { allowedHosts, generateToken } from "./security.js";
import { openBrowser } from "./system/open-browser.js";
import { WakeDetector } from "./system/wake.js";
import { KeepAwake } from "./system/keep-awake.js";
import { catchStrayErrors } from "./system/stray-errors.js";
import { lockDataDir, portFree } from "./system/data-lock.js";
import { DEMO_PORT, demoAgyUsage, demoChairCall, demoCheck, demoChecks, demoDir, demoSeat, isDemo, resetDemo, seedDemo } from "./demo/demo.js";

// Environment:
//   ROUNDTABLE_PORT      port to listen on (default 4545)
//   ROUNDTABLE_TOKEN     session token; `npm run dev` passes the saved dev token. Unset (npm start): a fresh one per run
//   ROUNDTABLE_DEV=1     dev mode: Vite serves the page, so don't serve dist/web
//   ROUNDTABLE_WEB_PORT  dev mode: the port of the Vite page (default 5173)
//   ROUNDTABLE_NO_OPEN=1 don't open the browser
//   ROUNDTABLE_DATA_DIR  override %LOCALAPPDATA%\Roundtable
//   --demo or ROUNDTABLE_DEMO=1  demo mode (Step 14): a made-up table with fake seats and a fake
//                        Chair, in its own folder (<data>\demo) on port 4546. It starts fresh every
//                        time and never starts claude, agy, codex or gh.

let up = false;
catchStrayErrors(() => up, () => process.exit(1));

const HOST = "127.0.0.1"; // A14 rule 1: never listen on other interfaces.
const demo = isDemo();
const port = Number(process.env.ROUNDTABLE_PORT ?? (demo ? DEMO_PORT : 4545));
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error(`ROUNDTABLE_PORT must be a port number, got "${process.env.ROUNDTABLE_PORT}"`);
}
const dev = process.env.ROUNDTABLE_DEV === "1";
const token = process.env.ROUNDTABLE_TOKEN || generateToken();

// Demo mode keeps everything in its own folder, so your real tables are never touched.
const dir = demo ? demoDir(dataDir()) : dataDir();
// Both before the demo is reset and the database is opened: a copy that can't stay must not change anything.
const lock = lockDataDir(dir);
if (!lock) {
  console.error(
    demo
      ? "Demo mode is already running in another window. Close that one (Ctrl+C) first, or open its link again."
      : `Roundtable is already running with this data folder: ${dir}\nUse the window that is open, or close it (Ctrl+C) and start again.`,
  );
  process.exit(1);
}
if (!(await portFree(port, HOST))) portTaken();
const demoFiles = demo ? startDemo(dir) : null;

function portTaken(): never {
  console.error(`Port ${port} is already in use by another program. Close that program, or set ROUNDTABLE_PORT to use another port.`);
  process.exit(1);
}

function startDemo(folder: string): ReturnType<typeof resetDemo> {
  try {
    return resetDemo(folder);
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}
function openOrExit(file: string): ReturnType<typeof openDb> {
  try {
    return openDb(file);
  } catch (err) {
    if (!(err instanceof NewerDatabase)) throw err;
    console.error(err.message);
    process.exit(1);
  }
}
const dbFile = path.join(dir, "roundtable.db");
const db = openOrExit(dbFile);
countTaskFolders(db, dir);
if (demoFiles) seedDemo(db, demoFiles.repo);
// Before anything reads a title: it goes into issues, pull requests, commits and phone pushes.
else await cleanOldTitles(db).catch((err: unknown) => console.error("Couldn't clean the saved titles:", err instanceof Error ? err.message : err));
const bus = new EventBus();
const runs = new RunManager(
  db,
  bus,
  demoFiles
    ? {
        dataDir: dir,
        findClaude: demoSeat(demoFiles.seatScript, "claude"),
        findAgy: demoSeat(demoFiles.seatScript, "agy"),
        findCodex: demoSeat(demoFiles.seatScript, "codex"),
      }
    : { dataDir: dir },
);
const inTheMiddle = (db.prepare("SELECT id FROM tasks WHERE state IN ('working', 'checking') ORDER BY id").all() as { id: number }[]).map((t) => t.id);
// Runs cut off when Roundtable last stopped; picked back up once everything is wired (A13).
const interrupted = runs.recover();
// The check loop (A8): finished runs are checked, then pushed as PRs or sent back with feedback.
const checks = new CheckLoop(db, bus, runs, demo ? { dataDir: dir, call: demoChairCall, gh: null } : { dataDir: dir });
const stuckChecks = checks.recover();
// The demo leaves the bridge out: turning it on would change Claude Code's real settings file.
const bridge = demo ? undefined : new ClaudeBridge({ dataDir: dir });
try {
  bridge?.refresh();
} catch (err) {
  console.warn("Couldn't bring Claude Code's usage bridge up to date:", err instanceof Error ? err.message : err);
}
// Which AIs are installed and signed in: one that isn't gets no tasks, and its card says why.
const setup = new SetupWatch((seat) => (demo ? Promise.resolve(demoCheck(seat)) : detectOne(seat)));
const usage = new UsageService(db, bus, bridge ? { claudeStatusFile: bridge.usageFile, setup } : { setup, readAgy: () => Promise.resolve(demoAgyUsage()), codexSessionsDir: null });
void usage.refreshAgy(true);
setup.onChange(() => bus.publish({ type: "usage" }));
// The router reads each seat's meter, so a seat that is filling up gets lighter models.
runs.setUsageReader(() => usage.snapshot().seats);
// Usage limits (A10): a seat out of usage holds or moves its tasks, and alerts fire once per window.
const limits = new LimitService(db, bus, usage);
runs.setLimitHook((taskId, seat, text) => {
  // It may have failed because the AI isn't signed in anymore.
  void setup.look([seat]);
  return limits.runFailed(taskId, seat, text);
});
checks.setLimits(limits);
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
runs.setWakeLook(() => wake.check());
const keepAwake = new KeepAwake(db, bus, demo ? { helper: null } : {});
// Phone notifications (A11): task moves and usage alerts, each event can be turned off.
const notifier = new Notifier({ db, bus, picksUp: (taskId) => runs.picksUp(taskId) });
limits.onAlert((alert) => notifier.alert(alert));
// GitHub Issues sync (A12): best-effort, never blocks a task.
const issues = demo ? undefined : new IssueSync(db, bus, { gh: realGh(), dataDir: dir });
checks.attach(starter);
checks.watch();
const chair = new Chair(db, bus, { dataDir: dir, usage, limits, ...(demo ? { call: demoChairCall } : {}) });
chair.recover();
// Starts queued tasks (approved plans, "@seat ...") once they are ready.
const dispatcher = new Dispatcher(db, starter, bus, undefined, () => usage.snapshot());
setup.onChange(() => dispatcher.tickAll());

const app = createApp({
  token,
  hosts: allowedHosts(port),
  version: packageVersion,
  webPort: dev ? Number(process.env.ROUNDTABLE_WEB_PORT ?? 5173) : undefined,
  demo,
  ...(demo ? { deps: { detectAll: () => Promise.resolve(demoChecks()), detectOne: (id) => Promise.resolve(demoCheck(id)) } } : {}),
  db,
  bus,
  runs,
  chair,
  checks,
  setup,
  usage,
  limits,
  bridge,
  notifier,
  issues,
  keepAwake,
  webDist: dev ? undefined : webDistDir,
});

const server = serve({ fetch: app.fetch, hostname: HOST, port }, () => {
  up = true;
  const authUrl = `http://${HOST}:${port}${AUTH_PATH}?token=${token}`;
  console.log(`Roundtable ${packageVersion}${demo ? " (demo)" : ""} on http://${HOST}:${port}`);
  if (demo) console.log("Demo mode: made-up tasks, fake seats and a fake Chair. Nothing real is started, and it starts fresh next time.");
  console.log(`Database: ${dbFile}`);
  if (interrupted.length > 0) {
    const resumed = runs.resumeAfterRestart(interrupted);
    console.log(`${interrupted.length} run(s) were cut off when Roundtable last stopped. ${resumed} picked back up; the rest wait in Failed.`);
  }
  const checked = checks.resumeChecks();
  if (checked > 0) console.log(`${checked} task(s) were cut off while being checked. The check starts again.`);
  if (stuckChecks > 0) console.log(`${stuckChecks} task(s) were cut off while being checked, more than once. They wait in Needs you.`);
  notifier.start(inTheMiddle);
  if (!demo) {
    for (const table of listTables(db)) void refreshGithubRepo(db, table).then((changed) => changed && bus.publish({ type: "table", tableId: table.id }));
  }
  wake.start();
  keepAwake.watch();
  issues?.watch();
  void issues?.syncAll();
  limits.tick();
  limits.watch();
  // Queued tasks start once it is known which AIs can take them.
  void setup.look().then(() => {
    const started = dispatcher.tickAll();
    if (started > 0) console.log(`Started ${started} queued task(s).`);
  });
  if (!dev) {
    console.log(`Open this link if the browser didn't open (it holds your session token):\n  ${authUrl}`);
    if (process.env.ROUNDTABLE_NO_OPEN !== "1") openBrowser(authUrl);
  }
});

server.on("error", (err: NodeJS.ErrnoException) => {
  if (err.code === "EADDRINUSE") {
    portTaken();
  }
  console.error(err);
  process.exit(1);
});

function shutdown(): void {
  dispatcher.stop();
  limits.stop();
  notifier.stop();
  wake.stop();
  keepAwake.stop();
  issues?.stop();
  checks.shutdown();
  chair.shutdown();
  runs.shutdown();
  server.close();
  db.close();
  lock?.release();
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
// The terminal window was closed.
process.on("SIGHUP", shutdown);
