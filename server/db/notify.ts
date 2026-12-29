// The phone notification settings (A11), kept as one JSON value in `settings`.
import { randomBytes } from "node:crypto";
import type { Database } from "better-sqlite3";
import { NOTIFY_EVENTS, type NotifyEvent, type NotifySettings } from "../../shared/types.js";

const KEY = "notify";
export const DEFAULT_NTFY_SERVER = "https://ntfy.sh";

type Stored = Omit<NotifySettings, "subscribeUrl">;

/** A topic nobody can guess: anyone who knows it can read the pushes. */
export function newTopic(): string {
  return "roundtable-" + randomBytes(18).toString("base64url");
}

/** "https://ntfy.example.com/" → "https://ntfy.example.com"; null when it isn't an http(s) address, or has a path: ntfy lives at the root, and a path is a topic. */
export function cleanServer(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.username || url.password || url.search || url.hash || url.pathname !== "/") return null;
  return url.origin;
}

/** "https://ntfy.sh/my-topic" → "https://ntfy.sh": what to write instead, or null when that isn't what is wrong. */
export function withoutTopic(raw: string): string | null {
  try {
    const { origin, pathname } = new URL(raw.trim());
    return pathname === "/" ? null : cleanServer(origin);
  } catch {
    return null;
  }
}

const defaults = (): Stored => ({
  on: false,
  server: DEFAULT_NTFY_SERVER,
  topic: newTopic(),
  events: Object.fromEntries(NOTIFY_EVENTS.map((e) => [e, true])) as Record<NotifyEvent, boolean>,
  lastError: null,
  lastSentAt: null,
});

function read(db: Database): Stored | null {
  const row = db.prepare("SELECT value FROM settings WHERE key = ?").get(KEY) as { value: string } | undefined;
  if (!row) return null;
  try {
    const v = JSON.parse(row.value) as Partial<Stored>;
    const d = defaults();
    return {
      on: v.on === true,
      server: (typeof v.server === "string" && (cleanServer(v.server) ?? withoutTopic(v.server))) || d.server,
      topic: typeof v.topic === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(v.topic) ? v.topic : d.topic,
      events: Object.fromEntries(NOTIFY_EVENTS.map((e) => [e, v.events?.[e] !== false])) as Record<NotifyEvent, boolean>,
      lastError: typeof v.lastError === "string" ? v.lastError : null,
      lastSentAt: typeof v.lastSentAt === "string" ? v.lastSentAt : null,
    };
  } catch {
    return null;
  }
}

function write(db: Database, s: Stored): void {
  db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(KEY, JSON.stringify(s));
}

const withUrl = (s: Stored): NotifySettings => ({ ...s, subscribeUrl: `${s.server}/${s.topic}` });

/** The settings; the first call makes and saves the random topic. */
export function getNotifySettings(db: Database): NotifySettings {
  let s = read(db);
  if (!s) {
    s = defaults();
    write(db, s);
  }
  return withUrl(s);
}

export type NotifyPatch = {
  on?: boolean | undefined;
  server?: string | undefined;
  events?: Partial<Record<NotifyEvent, boolean | undefined>> | undefined;
  newTopic?: boolean | undefined;
  lastError?: string | null | undefined;
  lastSentAt?: string | null | undefined;
};

export function saveNotifySettings(db: Database, patch: NotifyPatch): NotifySettings {
  const { subscribeUrl: _url, ...cur } = getNotifySettings(db);
  void _url;
  const next: Stored = {
    on: patch.on ?? cur.on,
    server: patch.server ?? cur.server,
    topic: patch.newTopic ? newTopic() : cur.topic,
    events: Object.fromEntries(NOTIFY_EVENTS.map((e) => [e, patch.events?.[e] ?? cur.events[e]])) as Record<NotifyEvent, boolean>,
    lastError: patch.lastError !== undefined ? patch.lastError : cur.lastError,
    lastSentAt: patch.lastSentAt !== undefined ? patch.lastSentAt : cur.lastSentAt,
  };
  write(db, next);
  return withUrl(next);
}
