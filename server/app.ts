import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { setCookie } from "hono/cookie";
import type { Database } from "better-sqlite3";
import type { CheckId, CheckItem, HealthResponse } from "../shared/types.js";
import { tablesApi, type ApiDeps } from "./api/tables.js";
import { chatApi } from "./api/chat.js";
import { notesApi } from "./api/notes.js";
import { runsApi } from "./api/runs.js";
import { tasksApi } from "./api/tasks.js";
import { usageApi } from "./api/usage.js";
import { routingApi } from "./api/routing.js";
import { notifyApi } from "./api/notify.js";
import { issuesApi } from "./api/issues.js";
import { powerApi } from "./api/power.js";
import { KeepAwake } from "./system/keep-awake.js";
import type { IssueSync } from "./git/issues.js";
import { Notifier } from "./notify/notifier.js";
import { savingProblem } from "./db/saver.js";
import { EventBus } from "./events.js";
import { dataDir } from "./paths.js";
import { RunError, RunManager } from "./runs/manager.js";
import { makeStarter } from "./runs/starter.js";
import { GitError } from "./git/repo.js";
import { Chair, ChairError } from "./chair/chair.js";
import type { CheckLoop } from "./chair/check.js";
import { detectAll, detectOne } from "./seats/detect.js";
import type { SetupWatch } from "./seats/setup.js";
import { UsageService } from "./usage/service.js";
import { LimitService } from "./usage/limits.js";
import type { ClaudeBridge } from "./usage/claude-bridge.js";
import { pickFolder } from "./system/pick-folder.js";
import { hostCheck, pageCheck, pageOrigins, tokenAuth, tokenCookie, tokensMatch } from "./security.js";

export type AppOptions = {
  token: string;
  hosts: Set<string>;
  version: string;
  /** Dev mode: the port Vite serves the page on. Its page may call the API too. */
  webPort?: number | undefined;
  /** Demo mode (Step 14): the page shows a Demo badge. */
  demo?: boolean;
  db: Database;
  /** Swappable system calls (detection, the folder dialog). Tests pass fakes. */
  deps?: Partial<ApiDeps>;
  /** Keeps the computer awake while seats work (A13). Tests leave it out. */
  keepAwake?: KeepAwake;
  /** Live-update bus. Tests pass their own to watch events. */
  bus?: EventBus;
  /** Starts and stops seat runs. Made from the bus when omitted. */
  runs?: RunManager;
  /** Which AIs are installed and signed in: the setup list's answers go there too. */
  setup?: SetupWatch;
  /** Usage meters (A10). Made from the bus when omitted. */
  usage?: UsageService;
  /** Usage limits and alerts (A10). Made from the usage meters when omitted (without its background timer). */
  limits?: LimitService;
  /** The opt-in Claude Code usage bridge. Omitted: its routes answer 404. */
  bridge?: ClaudeBridge;
  /** Phone notifications (A11). Made when omitted (not listening, so it sends nothing but tests). */
  notifier?: Notifier;
  /** GitHub Issues sync (A12). Omitted: "Sync now" answers 404. */
  issues?: IssueSync;
  /** Plans with the Chair. Made from the bus when omitted. */
  chair?: Chair;
  /** The check loop (Step 9). Without it, finished runs wait in Needs you and approve/feedback answer 400. */
  checks?: CheckLoop;
  /** Folder of the built web app. Omit in dev (Vite serves the page). */
  webDist?: string | undefined;
};

/** The path the browser is opened at. It swaps the token for a cookie. */
export const AUTH_PATH = "/api/auth";

export function createApp(opts: AppOptions): Hono {
  const app = new Hono();
  const bus = opts.bus ?? new EventBus();
  const runs = opts.runs ?? new RunManager(opts.db, bus, { dataDir: dataDir() });
  const usage = opts.usage ?? new UsageService(opts.db, bus);
  const limits = opts.limits ?? new LimitService(opts.db, bus, usage);
  const starter = makeStarter(runs, opts.checks, limits);
  const chair = opts.chair ?? new Chair(opts.db, bus, { dataDir: dataDir(), usage });

  const cookie = tokenCookie(opts.hosts);
  app.use("*", hostCheck(opts.hosts));

  // Opened once by Roundtable itself with ?token=. Sets the cookie and
  // redirects so the token leaves the address bar.
  app.get(AUTH_PATH, (c) => {
    if (!tokensMatch(c.req.query("token"), opts.token)) {
      return c.json({ error: "Missing or wrong session token" }, 401);
    }
    setCookie(c, cookie, opts.token, {
      httpOnly: true,
      sameSite: "Strict",
      path: "/",
    });
    return c.redirect("/", 302);
  });

  const api = new Hono();
  api.use("*", pageCheck(pageOrigins(opts.hosts, opts.webPort)));
  api.use("*", tokenAuth(opts.token, cookie));
  api.onError((err, c) => {
    if (err instanceof GitError) return c.json({ error: err.message }, 400);
    if (err instanceof ChairError) return c.json({ error: err.message }, err.status);
    const problem = savingProblem(err);
    if (problem) {
      console.error(problem);
      return c.json({ error: `${problem} Then try again.` }, 503);
    }
    console.error(err);
    return c.json({ error: "Something went wrong on the server. See the terminal for details." }, 500);
  });
  api.get("/health", (c) => c.json<HealthResponse>({ ok: true, name: "roundtable", version: opts.version, demo: opts.demo === true }));
  const looks = { detectAll: () => detectAll(), detectOne: (id: CheckId) => detectOne(id), ...opts.deps };
  const noted = <T extends CheckItem | CheckItem[]>(found: T): T => {
    opts.setup?.note(Array.isArray(found) ? found : [found]);
    return found;
  };
  api.route(
    "/",
    tablesApi(opts.db, {
      pickFolder,
      demo: opts.demo === true,
      ...opts.deps,
      detectAll: () => looks.detectAll().then(noted),
      detectOne: (id) => looks.detectOne(id).then(noted),
    }, bus),
  );
  api.route(
    "/",
    tasksApi(opts.db, bus, {
      isRunning: (id) => starter.isActive(id),
      pressed: (id) => opts.checks?.pressed(id),
      start: (id) => {
        try {
          return { task: starter.start(id).task };
        } catch (err) {
          if (err instanceof RunError) return { error: err.message };
          throw err;
        }
      },
    }),
  );
  api.route("/", runsApi(opts.db, starter, opts.checks));
  api.route("/", notesApi(opts.db, bus));
  api.route("/", chatApi(opts.db, chair));
  api.route("/", usageApi({ db: opts.db, usage, limits, bridge: opts.bridge ?? null }));
  api.route("/", routingApi(opts.db));
  api.route("/", issuesApi({ db: opts.db, issues: opts.issues ?? null }));
  api.route("/", powerApi(opts.keepAwake ?? new KeepAwake(opts.db, bus, { helper: null })));
  api.route("/", notifyApi({ db: opts.db, notifier: opts.notifier ?? new Notifier({ db: opts.db, bus }) }));
  api.all("*", (c) => c.json({ error: "Not found" }, 404));
  app.route("/api", api);

  if (opts.webDist && existsSync(opts.webDist)) {
    const webDist = opts.webDist;
    app.use("*", serveStatic({ root: webDist }));
    // Single-page app: any other GET gets index.html. An update can build new files while
    // this runs, so it is read each time, and a file that is gone is never answered with a page.
    app.get("*", (c) => {
      if (path.posix.extname(c.req.path)) return c.text("Not found", 404);
      try {
        return c.html(readFileSync(path.join(webDist, "index.html"), "utf8"));
      } catch {
        return c.text("Roundtable's page is being built. Reload in a moment.", 503);
      }
    });
  }

  return app;
}
