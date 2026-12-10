// `npm run dev` only: the session token is kept in <data dir>\dev-token so every
// dev run reuses it and an open tab stays signed in. `npm start` never reads it
// and makes a fresh token per run.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { generateToken } from "./security.js";

const VALID = /^[0-9a-f]{64}$/;

export function devTokenFile(dir: string): string {
  return path.join(dir, "dev-token");
}

/** Reads the saved dev token, or makes and saves a new one if it's missing or malformed. */
export function loadDevToken(dir: string): string {
  const file = devTokenFile(dir);
  try {
    const saved = readFileSync(file, "utf8").trim();
    if (VALID.test(saved)) return saved;
  } catch {
    // no file yet
  }
  const token = generateToken();
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, token, { encoding: "utf8", mode: 0o600 });
  return token;
}
