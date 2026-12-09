import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { setCookie } from "hono/cookie";
import type { HealthResponse } from "../shared/types.js";
import { TOKEN_COOKIE, hostCheck, tokenAuth, tokensMatch } from "./security.js";

export type AppOptions = {
  token: string;
  hosts: Set<string>;
  version: string;
  /** Folder of the built web app. Omit in dev (Vite serves the page). */
  webDist?: string | undefined;
};

/** The path the browser is opened at. It swaps the token for a cookie. */
export const AUTH_PATH = "/api/auth";

export function createApp(opts: AppOptions): Hono {
  const app = new Hono();

  app.use("*", hostCheck(opts.hosts));

  // Opened once by Roundtable itself with ?token=. Sets the cookie and
  // redirects so the token leaves the address bar.
  app.get(AUTH_PATH, (c) => {
    if (!tokensMatch(c.req.query("token"), opts.token)) {
      return c.json({ error: "Missing or wrong session token" }, 401);
    }
    setCookie(c, TOKEN_COOKIE, opts.token, {
      httpOnly: true,
      sameSite: "Strict",
      path: "/",
    });
    return c.redirect("/", 302);
  });

  const api = new Hono();
  api.use("*", tokenAuth(opts.token));
  api.get("/health", (c) => c.json<HealthResponse>({ ok: true, name: "roundtable", version: opts.version }));
  api.all("*", (c) => c.json({ error: "Not found" }, 404));
  app.route("/api", api);

  if (opts.webDist && existsSync(opts.webDist)) {
    const webDist = opts.webDist;
    const indexHtml = readFileSync(path.join(webDist, "index.html"), "utf8");
    app.use("*", serveStatic({ root: webDist }));
    // Single-page app: any other GET gets index.html.
    app.get("*", (c) => c.html(indexHtml));
  }

  return app;
}
