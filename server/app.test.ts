import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { AUTH_PATH, createApp } from "./app.js";
import { openDb } from "./db/index.js";
import { TOKEN_COOKIE, TOKEN_HEADER, allowedHosts, generateToken, tokensMatch } from "./security.js";

const token = generateToken();
const db = openDb(":memory:");
const app = createApp({ token, hosts: allowedHosts(4545), version: "0.0.0-test", db });
const host = { host: "127.0.0.1:4545" };

describe("Host check", () => {
  it("refuses a foreign Host with 403", async () => {
    const res = await app.request("/api/health", { headers: { host: "evil.example:4545", [TOKEN_HEADER]: token } });
    expect(res.status).toBe(403);
  });

  it("refuses the right host on the wrong port", async () => {
    const res = await app.request("/api/health", { headers: { host: "127.0.0.1:9999", [TOKEN_HEADER]: token } });
    expect(res.status).toBe(403);
  });

  it("accepts localhost", async () => {
    const res = await app.request("/api/health", { headers: { host: "localhost:4545", [TOKEN_HEADER]: token } });
    expect(res.status).toBe(200);
  });
});

describe("Session token", () => {
  it("returns 401 without a token", async () => {
    const res = await app.request("/api/health", { headers: host });
    expect(res.status).toBe(401);
  });

  it("returns 401 (not 404) for an unknown API route without a token", async () => {
    const res = await app.request("/api/nope", { headers: host });
    expect(res.status).toBe(401);
  });

  it("returns 401 with a wrong token", async () => {
    const res = await app.request("/api/health", { headers: { ...host, [TOKEN_HEADER]: generateToken() } });
    expect(res.status).toBe(401);
  });

  it("accepts the token as a cookie", async () => {
    const res = await app.request("/api/health", { headers: { ...host, cookie: `${TOKEN_COOKIE}=${token}` } });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, name: "roundtable", version: "0.0.0-test", demo: false });
  });

  it("accepts the token as a header", async () => {
    const res = await app.request("/api/health", { headers: { ...host, [TOKEN_HEADER]: token } });
    expect(res.status).toBe(200);
  });

  it("auth route sets an HttpOnly, SameSite=Strict cookie and redirects", async () => {
    const res = await app.request(`${AUTH_PATH}?token=${token}`, { headers: host });
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/");
    const cookie = res.headers.get("set-cookie") ?? "";
    expect(cookie).toContain(`${TOKEN_COOKIE}=${token}`);
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Strict");
  });

  it("auth route refuses a wrong token", async () => {
    const res = await app.request(`${AUTH_PATH}?token=wrong`, { headers: host });
    expect(res.status).toBe(401);
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("tokensMatch handles different lengths without throwing", () => {
    expect(tokensMatch("short", token)).toBe(false);
    expect(tokensMatch(undefined, token)).toBe(false);
    expect(tokensMatch(token, token)).toBe(true);
  });
});

describe("Serving the built web app", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "rt web "));
  writeFileSync(path.join(dir, "index.html"), "<h1>Roundtable</h1>");
  const prod = createApp({ token, hosts: allowedHosts(4545), version: "0.0.0-test", db, webDist: dir });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("serves the page without a token", async () => {
    const res = await prod.request("/", { headers: host });
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("Roundtable");
  });

  it("falls back to index.html for app routes", async () => {
    const res = await prod.request("/settings", { headers: host });
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("Roundtable");
  });

  it("does not let the fallback swallow API routes", async () => {
    const res = await prod.request("/api/nope", { headers: host });
    expect(res.status).toBe(401);
    const authed = await prod.request("/api/nope", { headers: { ...host, [TOKEN_HEADER]: token } });
    expect(authed.status).toBe(404);
  });

  it("still checks the Host for static files", async () => {
    const res = await prod.request("/", { headers: { host: "evil.example" } });
    expect(res.status).toBe(403);
  });
});
