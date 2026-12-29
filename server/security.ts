import { randomBytes, timingSafeEqual } from "node:crypto";
import type { MiddlewareHandler } from "hono";
import { getCookie } from "hono/cookie";

/**
 * The cookie with the session token. Browsers share cookies between all ports of an
 * address, so its name holds the port: the demo and a real Roundtable each keep their own.
 */
export function tokenCookie(hosts: Set<string>): string {
  return `rt_token_${/:(\d+)$/.exec([...hosts][0] ?? "")?.[1] ?? 80}`;
}
export const TOKEN_HEADER = "x-roundtable-token";

/** A random session token. Hex, so it never needs quoting in a URL or command. */
export function generateToken(): string {
  return randomBytes(32).toString("hex");
}

export function tokensMatch(given: string | undefined, expected: string): boolean {
  if (!given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  // timingSafeEqual throws on unequal lengths, so check first.
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Hosts the server answers to. Anything else is refused (blocks DNS rebinding). */
export function allowedHosts(port: number): Set<string> {
  const names = ["127.0.0.1", "localhost"];
  // Browsers leave the usual port out of the Host header.
  return new Set(names.flatMap((name) => (port === 80 ? [`${name}:${port}`, name] : [`${name}:${port}`])));
}

/** A14 rule 1: refuse any request whose Host header is not ours. */
export function hostCheck(hosts: Set<string>): MiddlewareHandler {
  return async (c, next) => {
    const host = c.req.header("host")?.toLowerCase();
    if (!host || !hosts.has(host)) {
      return c.json({ error: "Forbidden host" }, 403);
    }
    await next();
  };
}

/** The addresses Roundtable's own page can have. `webPort` is the dev page's own port (`npm run dev`). */
export function pageOrigins(hosts: Set<string>, webPort?: number): Set<string> {
  const all = [...hosts, ...(webPort ? allowedHosts(webPort) : [])];
  return new Set(all.map((host) => new URL(`http://${host}`).origin));
}

/**
 * A14 rule 1: only Roundtable's own page, or a program that has the token, may call
 * the API. The browser sends the cookie along from every page on 127.0.0.1, whatever
 * its port, so the cookie alone doesn't say who is asking; Origin and Sec-Fetch-Site
 * do, and a page can't change them. Programs like curl send neither.
 */
export function pageCheck(origins: Set<string>): MiddlewareHandler {
  return async (c, next) => {
    const origin = c.req.header("origin");
    const site = c.req.header("sec-fetch-site");
    if ((origin !== undefined && !origins.has(origin.toLowerCase())) || (site !== undefined && site !== "same-origin" && site !== "none")) {
      return c.json({ error: "This page isn't Roundtable's, so it can't use it" }, 403);
    }
    // A plain form can send a body without asking the browser first, but never JSON, and never the token header.
    if (!["GET", "HEAD", "OPTIONS"].includes(c.req.method) && c.req.header(TOKEN_HEADER) === undefined) {
      const type = c.req.header("content-type");
      const hasBody = Number(c.req.header("content-length") ?? 0) > 0 || c.req.header("transfer-encoding") !== undefined;
      if (type === undefined ? hasBody : !/^application\/json\s*(;|$)/i.test(type)) {
        return c.json({ error: "Send the request as JSON (content-type: application/json)" }, 415);
      }
    }
    await next();
  };
}

/** A14 rule 1: every API call needs the session token (cookie, or header for scripts). */
export function tokenAuth(token: string, cookie: string): MiddlewareHandler {
  return async (c, next) => {
    // Either will do: an old cookie doesn't stand in the way of the right header.
    if (!tokensMatch(getCookie(c, cookie), token) && !tokensMatch(c.req.header(TOKEN_HEADER), token)) {
      return c.json({ error: "Missing or wrong session token" }, 401);
    }
    await next();
  };
}
