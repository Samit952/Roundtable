// The oldest Node.js Roundtable asks for has to suit the packages in the lock file, and be the same everywhere.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { packageRoot } from "./paths.js";

const read = (file: string) => readFileSync(path.join(packageRoot, file), "utf8");
const engines = (JSON.parse(read("package.json")) as { engines: { node: string } }).engines.node;
const oldest = engines.replace(">=", "");
const check = (version: string) => spawnSync(process.execPath, [path.join(packageRoot, "scripts", "check-node.mjs"), version], { encoding: "utf8" });

const parts = (v: string): [number, number, number] => {
  const [a = 0, b = 0, c = 0] = v.split(".").map(Number);
  return [a, b, c];
};
const atLeast = (v: string, min: string) => {
  const [a, b] = [parts(v), parts(min)];
  const i = a.findIndex((n, k) => n !== b[k]);
  return i < 0 || (a[i] as number) > (b[i] as number);
};
/** Enough of a version range for what packages write here: "^20.19.0 || >=22.12.0", ">= 18", "18". */
const suits = (version: string, range: string) =>
  range.split("||").some((r) => {
    const m = /^(\^|>=|)\s*(\d[\d.]*)$/.exec(r.trim());
    if (!m) throw new Error(`This test can't read the range "${range}"`);
    return atLeast(version, m[2] ?? "") && (m[1] === ">=" || parts(version)[0] === parts(m[2] ?? "")[0]);
  });

describe("the Node.js version Roundtable asks for", () => {
  it("suits every package in the lock file", () => {
    const { packages } = JSON.parse(read("package-lock.json")) as { packages: Record<string, { engines?: { node?: string } }> };
    const tooOld = Object.entries(packages).filter(([, p]) => p.engines?.node && !suits(oldest, p.engines.node));
    expect(tooOld.map(([name, p]) => `${name} wants ${p.engines?.node ?? ""}`)).toEqual([]);
    expect(packages[""]?.engines?.node).toBe(engines);
  });

  it("is the one the README names", () => {
    expect(read("README.md")).toContain(`[Node.js](https://nodejs.org) ${oldest} or newer`);
    expect(read("README.md")).toContain(`![Node ${oldest}+]`);
  });

  it("is checked before a build or a start, with what to do", () => {
    expect(check(`v${oldest}.0`)).toMatchObject({ status: 0, stderr: "" });
    expect(check("v24.1.0").status).toBe(0);
    for (const old of ["v22.12.0", "v20.19.4"]) {
      const r = check(old);
      expect(r.status).toBe(1);
      expect(r.stderr).toContain(`Roundtable needs Node.js ${oldest} or newer, and this is ${old.slice(1)}.`);
      expect(r.stderr).toContain("https://nodejs.org");
    }
    const { scripts } = JSON.parse(read("package.json")) as { scripts: Record<string, string> };
    for (const s of ["prebuild", "predev", "preserve"]) expect(scripts[s]).toBe("node scripts/check-node.mjs");
  });
});
