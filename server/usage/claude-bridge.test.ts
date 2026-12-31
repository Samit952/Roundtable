import { execSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ClaudeBridge } from "./claude-bridge.js";
import { claudeStatusUsage } from "./readings.js";

let dir: string;
let settingsPath: string;
let dataDir: string;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "rt bridge "));
  settingsPath = path.join(dir, "claude", "settings.json");
  dataDir = path.join(dir, "Roundtable data");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const statusJson = JSON.stringify({
  model: { display_name: "Opus" },
  rate_limits: { five_hour: { used_percentage: 41.5, resets_at: 1765555200 }, seven_day: { used_percentage: 12, resets_at: 1766000000 } },
});

function settings(): Record<string, unknown> {
  return JSON.parse(readFileSync(settingsPath, "utf8")) as Record<string, unknown>;
}

describe("the Claude Code usage bridge", () => {
  it("is off until turned on, and turning it on keeps your status line and the rest of the file", () => {
    const bridge = new ClaudeBridge({ dataDir, settingsPath });
    expect(bridge.status()).toMatchObject({ installed: false, previousCommand: null });
    // No settings file yet: one is made with only the status line.
    bridge.install(new Date("2026-12-12T15:00:00Z"));
    expect(bridge.status()).toMatchObject({ installed: true, backupPath: null });
    expect(Object.keys(settings())).toEqual(["statusLine"]);
    bridge.uninstall();
    expect(settings()).toEqual({});
    expect(bridge.status().installed).toBe(false);
  });

  it("backs up the file, chains the old status line, and Turn off puts it back", () => {
    const original = { model: "opus", statusLine: { type: "command", command: "echo mine", padding: 1 }, permissions: { allow: ["Bash(npm run *)"] } };
    mkdirSync(path.dirname(settingsPath), { recursive: true });
    writeFileSync(settingsPath, JSON.stringify(original));
    const bridge = new ClaudeBridge({ dataDir, settingsPath });
    const info = bridge.install(new Date("2026-12-12T15:00:00Z"));
    expect(info).toMatchObject({ installed: true, previousCommand: "echo mine" });
    expect(info.backupPath && JSON.parse(readFileSync(info.backupPath, "utf8"))).toEqual(original);
    const after = settings();
    expect(after.model).toBe("opus");
    expect(after.permissions).toEqual(original.permissions);
    const line = after.statusLine as { command: string; padding: number };
    expect(line.padding).toBe(1);
    expect(line.command).toMatch(/--pass \| \(echo mine\)$/);

    // The command Claude Code would run: saves the numbers and the old status line still prints.
    const printed = execSync(line.command, { input: statusJson, encoding: "utf8" });
    expect(printed.trim()).toBe("mine");
    const saved = JSON.parse(readFileSync(bridge.usageFile, "utf8")) as unknown;
    const reading = claudeStatusUsage(saved, new Date("2025-12-12T10:00:00Z"));
    expect(reading?.fiveHour).toEqual({ pct: 41.5, resetsAt: new Date(1765555200 * 1000).toISOString(), reset: false });
    expect(reading?.weekly?.pct).toBe(12);
    expect(reading?.source).toBe("Claude Code's status line");
    // Only the usage numbers are kept.
    expect(Object.keys(saved as object).sort()).toEqual(["rate_limits", "readAt"]);

    bridge.uninstall();
    expect(settings()).toEqual(original);
  });

  it.skipIf(process.platform === "win32")("keeps an old status line with && whole, so all of it reads the JSON", () => {
    mkdirSync(path.dirname(settingsPath), { recursive: true });
    writeFileSync(settingsPath, JSON.stringify({ statusLine: { type: "command", command: "true && cat" } }));
    const bridge = new ClaudeBridge({ dataDir, settingsPath });
    bridge.install();
    const line = settings().statusLine as { command: string };
    const printed = execSync(line.command, { input: statusJson, encoding: "utf8" });
    expect(line.command).toMatch(/--pass \| \(true && cat\)$/);
    expect(printed).toBe(statusJson);
    expect(existsSync(bridge.usageFile)).toBe(true);
  });

  it("leaves a status line you changed since alone", () => {
    const bridge = new ClaudeBridge({ dataDir, settingsPath });
    bridge.install();
    writeFileSync(settingsPath, JSON.stringify({ statusLine: { type: "command", command: "my-new-line" } }));
    expect(bridge.status().installed).toBe(false);
    bridge.uninstall();
    expect(settings()).toEqual({ statusLine: { type: "command", command: "my-new-line" } });
  });

  it("refuses a settings file that isn't valid JSON, and changes nothing", () => {
    mkdirSync(path.dirname(settingsPath), { recursive: true });
    writeFileSync(settingsPath, "{ not json");
    const bridge = new ClaudeBridge({ dataDir, settingsPath });
    expect(() => bridge.install()).toThrow(/isn't valid JSON/);
    expect(readFileSync(settingsPath, "utf8")).toBe("{ not json");
  });

  it("never fails the status line, even on input that isn't JSON", () => {
    const bridge = new ClaudeBridge({ dataDir, settingsPath });
    bridge.install();
    const script = path.join(dataDir, "claude-usage-bridge.mjs");
    const r = spawnSync(process.execPath, [script, bridge.usageFile, "--pass"], { input: "nope", encoding: "utf8" });
    expect(r.status).toBe(0);
    expect(r.stdout).toBe("nope");
    expect(existsSync(bridge.usageFile)).toBe(false);
  });

  const save = (text: string) => {
    mkdirSync(path.dirname(settingsPath), { recursive: true });
    writeFileSync(settingsPath, text);
  };
  const backups = () => readdirSync(path.dirname(settingsPath)).filter((n) => n !== "settings.json");

  it("changes nothing but the status line, and Turn off gives the file back character for character", () => {
    for (const text of [
      '\uFEFF{\r\n    "env": {"A" : "b"},\r\n    "statusLine" : {"type":"command",  "command":"mine"},\r\n    "model": "opus"\r\n}',
      '{"model":"opus","list":[1,2]}\n\n',
    ]) {
      save(text);
      const bridge = new ClaudeBridge({ dataDir, settingsPath });
      expect(bridge.install().installed).toBe(true);
      const on = readFileSync(settingsPath, "utf8");
      expect(on.replace(/"statusLine"[\s\S]*?\}/, "")).toBe(text.replace(/"statusLine"[\s\S]*?\}/, "").replace(/(?<=,2\])(?=\}\n)/, ", "));
      bridge.uninstall();
      expect(readFileSync(settingsPath, "utf8")).toBe(text);
    }
  });

  it.skipIf(process.platform === "win32")("keeps a linked settings file a link, and its access settings", () => {
    const real = path.join(dir, "dotfiles.json");
    writeFileSync(real, "{}");
    chmodSync(real, 0o600);
    mkdirSync(path.dirname(settingsPath), { recursive: true });
    symlinkSync(real, settingsPath);
    const bridge = new ClaudeBridge({ dataDir, settingsPath });
    bridge.install();
    expect(lstatSync(settingsPath).isSymbolicLink()).toBe(true);
    expect(readFileSync(real, "utf8")).toContain("claude-usage-bridge.mjs");
    expect(statSync(real).mode & 0o777).toBe(0o600);
    bridge.uninstall();
    expect(readFileSync(real, "utf8")).toBe("{}");
  });

  it("keeps one backup while it is on and none after Turn off", () => {
    save("{}");
    const bridge = new ClaudeBridge({ dataDir, settingsPath });
    writeFileSync(path.join(path.dirname(settingsPath), "settings.json.roundtable-backup-mine"), "yours");
    writeFileSync(path.join(path.dirname(settingsPath), "settings.json.roundtable-backup-2026-12-11T15-00-00-000Z"), "{}");
    const info = bridge.install(new Date("2026-12-12T15:00:00Z"));
    expect(backups()).toEqual([path.basename(info.backupPath ?? ""), "settings.json.roundtable-backup-mine"]);
    bridge.uninstall();
    expect(backups()).toEqual(["settings.json.roundtable-backup-mine"]);
  });

  it("follows the node program to its new place at the next start", () => {
    const text = '{ "statusLine": { "type": "command", "command": "echo mine", "padding": 1 } }';
    save(text);
    new ClaudeBridge({ dataDir, settingsPath, nodePath: "/old/node" }).install();
    const line = settings().statusLine as object;
    writeFileSync(settingsPath, JSON.stringify({ statusLine: { ...line, padding: 4 } }));
    const bridge = new ClaudeBridge({ dataDir, settingsPath, nodePath: "/new/node" });
    bridge.refresh();
    expect(bridge.status()).toMatchObject({ installed: true, previousCommand: "echo mine" });
    expect(settings().statusLine).toMatchObject({ padding: 4, command: expect.stringMatching(/^"\/new\/node" .*\| \(echo mine\)$/) as string });
    bridge.uninstall();
    expect(settings()).toEqual(JSON.parse(text));
    // Off, or on a status line of yours, a start changes nothing.
    new ClaudeBridge({ dataDir, settingsPath, nodePath: "/newer/node" }).refresh();
    expect(settings()).toEqual(JSON.parse(text));
  });

  it("keeps the options of your status line while it is on", () => {
    save(JSON.stringify({ statusLine: { type: "command", command: "echo mine", padding: 2, refreshInterval: 5 } }));
    new ClaudeBridge({ dataDir, settingsPath }).install();
    expect(settings().statusLine).toMatchObject({ padding: 2, refreshInterval: 5 });
  });

  it.skipIf(process.platform === "win32")("runs a status line command that ends in a comment", () => {
    save(JSON.stringify({ statusLine: { type: "command", command: "echo mine # my line" } }));
    new ClaudeBridge({ dataDir, settingsPath }).install();
    expect(execSync((settings().statusLine as { command: string }).command, { input: statusJson, encoding: "utf8" }).trim()).toBe("mine");
  });

  it("doesn't take the old numbers of an idle window for new ones", () => {
    const bridge = new ClaudeBridge({ dataDir, settingsPath });
    bridge.install();
    const script = path.join(dataDir, "claude-usage-bridge.mjs");
    const resets_at = Math.floor(Date.now() / 1000) + 3 * 3600;
    const says = (session_id: string, used_percentage: number, reset = resets_at) => {
      const input = JSON.stringify({ session_id, rate_limits: { five_hour: { used_percentage, resets_at: reset } } });
      expect(spawnSync(process.execPath, [script, bridge.usageFile], { input, encoding: "utf8" }).status).toBe(0);
      const saved = JSON.parse(readFileSync(bridge.usageFile, "utf8")) as { rate_limits: { five_hour: { used_percentage: number } } };
      return saved.rate_limits.five_hour.used_percentage;
    };
    expect(says("idle", 20)).toBe(20);
    expect(says("busy", 95)).toBe(95);
    expect(says("idle", 20)).toBe(95);
    // A window that was open from before the bridge.
    expect(says("older", 30)).toBe(95);
    expect(says("older", 30)).toBe(95);
    expect(says("last-week", 99, resets_at - 5 * 3600)).toBe(95);
    // A bigger plan: the same window reports less after its next reply.
    expect(says("busy", 19)).toBe(19);
    // The next window starts low.
    expect(says("new", 3, resets_at + 5 * 3600)).toBe(3);
  });
});
