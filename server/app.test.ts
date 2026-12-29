import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { AUTH_PATH, createApp } from "./app.js";
import { openDb } from "./db/index.js";
import { TOKEN_HEADER, allowedHosts, generateToken, pageOrigins, tokenCookie, tokensMatch } from "./security.js";

const token = generateToken();
const TOKEN_COOKIE = tokenCookie(allowedHosts(4545));
const db = openDb(":memory:");
const app = createApp({ token, hosts: allowedHosts(4545), version: "0.0.0-test", db });
const host = { host: "127.0.0.1:4545" };

describe("the port browsers leave out", () => {
  it("is answered on port 80, with and without the number", () => {
    expect([...allowedHosts(80)]).toEqual(["127.0.0.1:80", "127.0.0.1", "localhost:80", "localhost"]);
    expect([...pageOrigins(allowedHosts(80))]).toEqual(["http://127.0.0.1", "http://localhost"]);
    expect(allowedHosts(4545).has("localhost")).toBe(false);
  });
});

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

  it("keeps a Roundtable on another port signed in, in the same browser", async () => {
    const jar = new Map<string, string>();
    const other = generateToken();
    const demo = createApp({ token: other, hosts: allowedHosts(4546), version: "0.0.0-test", db, demo: true });
    // A browser keeps one cookie per name for 127.0.0.1, whatever the port.
    for (const [at, key, port] of [[app, token, 4545], [demo, other, 4546]] as const) {
      const set = (await at.request(`${AUTH_PATH}?token=${key}`, { headers: { host: `127.0.0.1:${port}` } })).headers.get("set-cookie") ?? "";
      const [name, value] = (set.split(";")[0] ?? "").split("=");
      jar.set(name ?? "", value ?? "");
    }
    const cookie = [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
    expect((await app.request("/api/health", { headers: { ...host, cookie } })).status).toBe(200);
    expect((await demo.request("/api/health", { headers: { host: "127.0.0.1:4546", cookie } })).status).toBe(200);
  });

  it("takes the right header beside a wrong cookie", async () => {
    const res = await app.request("/api/health", { headers: { ...host, cookie: `${TOKEN_COOKIE}=${generateToken()}`, [TOKEN_HEADER]: token } });
    expect(res.status).toBe(200);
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

describe("Which page is asking", () => {
  const cookie = { ...host, cookie: `${TOKEN_COOKIE}=${token}` };
  const own = { origin: "http://127.0.0.1:4545", "sec-fetch-site": "same-origin" };
  const json = { "content-type": "application/json" };
  const post = async (headers: Record<string, string>, on = app) => (await on.request("/api/tables/1/notes-nowhere", { method: "POST", headers, body: "{}" })).status;

  it("lets Roundtable's own page in, by either name", async () => {
    // 404: past the gate, to a route that doesn't exist.
    expect(await post({ ...cookie, ...own, ...json })).toBe(404);
    expect(await post({ ...cookie, ...own, origin: "http://localhost:4545", host: "localhost:4545", ...json })).toBe(404);
    expect((await app.request("/api/health", { headers: { ...cookie, "sec-fetch-site": "same-origin" } })).status).toBe(200);
    expect((await app.request("/api/health", { headers: { ...cookie, "sec-fetch-site": "none" } })).status).toBe(200);
  });

  it("refuses any other page, also one on this computer", async () => {
    for (const origin of ["http://127.0.0.1:3000", "http://localhost:5173", "https://example.com", "null", "https://127.0.0.1:4545"]) {
      expect(await post({ ...cookie, origin, ...json }), origin).toBe(403);
      expect((await app.request("/api/health", { headers: { ...cookie, origin } })).status, origin).toBe(403);
    }
    for (const site of ["same-site", "cross-site"]) {
      expect(await post({ ...cookie, "sec-fetch-site": site, ...json }), site).toBe(403);
      expect((await app.request("/api/events", { headers: { ...cookie, "sec-fetch-site": site } })).status, site).toBe(403);
    }
  });

  it("takes a body only as JSON", async () => {
    expect(await post({ ...cookie, "content-type": "text/plain" })).toBe(415);
    expect(await post({ ...cookie, "content-type": "application/x-www-form-urlencoded" })).toBe(415);
    expect(await post({ ...cookie, "content-type": "application/json; charset=utf-8" })).toBe(404);
    expect((await app.request("/api/nowhere", { method: "POST", headers: cookie })).status).toBe(404);
  });

  it("goes on working for a script that has the token", async () => {
    // What `curl -d` sends.
    expect(await post({ ...host, [TOKEN_HEADER]: token, "content-type": "application/x-www-form-urlencoded" })).toBe(404);
    expect((await app.request("/api/health", { headers: { ...host, [TOKEN_HEADER]: token } })).status).toBe(200);
  });

  it("lets the dev page in on its own port, in dev mode only", async () => {
    const dev = createApp({ token, hosts: allowedHosts(4545), version: "0.0.0-test", db, webPort: 5173 });
    const vite = { ...cookie, ...json, origin: "http://127.0.0.1:5173", "sec-fetch-site": "same-origin" };
    expect(await post(vite, dev)).toBe(404);
    expect(await post(vite)).toBe(403);
    expect(await post({ ...vite, origin: "http://127.0.0.1:3000" }, dev)).toBe(403);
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

  it("follows a new build that replaced the page while it runs", async () => {
    writeFileSync(path.join(dir, "index.html"), '<script src="/assets/index-new.js"></script>');
    expect(await (await prod.request("/table/1", { headers: host })).text()).toContain("index-new.js");
    expect((await prod.request("/assets/index-old.js", { headers: host })).status).toBe(404);
    rmSync(path.join(dir, "index.html"));
    const res = await prod.request("/table/1", { headers: host });
    expect([res.status, await res.text()]).toEqual([503, "Roundtable's page is being built. Reload in a moment."]);
    writeFileSync(path.join(dir, "index.html"), "<h1>Roundtable</h1>");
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
