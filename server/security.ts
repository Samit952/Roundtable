import { randomBytes, timingSafeEqual } from "node:crypto";
import type { MiddlewareHandler } from "hono";
import { getCookie } from "hono/cookie";

export const TOKEN_COOKIE = "rt_token";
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
  return new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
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

/** A14 rule 1: every API call needs the session token (cookie, or header for scripts). */
export function tokenAuth(token: string): MiddlewareHandler {
  return async (c, next) => {
    const given = getCookie(c, TOKEN_COOKIE) ?? c.req.header(TOKEN_HEADER);
    if (!tokensMatch(given, token)) {
      return c.json({ error: "Missing or wrong session token" }, 401);
    }
    await next();
  };
}
