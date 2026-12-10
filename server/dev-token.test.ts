import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { devTokenFile, loadDevToken } from "./dev-token.js";

const dirs: string[] = [];
function tempDir(): string {
  const d = mkdtempSync(path.join(tmpdir(), "rt-devtoken-"));
  dirs.push(d);
  return d;
}
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe("dev token", () => {
  it("makes a token once and reuses it on the next run", () => {
    const dir = path.join(tempDir(), "nested");
    const first = loadDevToken(dir);
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(readFileSync(devTokenFile(dir), "utf8")).toBe(first);
    expect(loadDevToken(dir)).toBe(first);
  });

  it("replaces a malformed file", () => {
    const dir = tempDir();
    writeFileSync(devTokenFile(dir), "not a token");
    const token = loadDevToken(dir);
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    expect(readFileSync(devTokenFile(dir), "utf8")).toBe(token);
  });
});
