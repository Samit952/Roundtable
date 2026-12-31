// GitHub Issues sync (A12): open an issue for each new task, close it with a
// link to the PR when the task is done, and import issues labeled
// `roundtable` (with an optional `seat:<seat>` label) as tasks. Best-effort:
// a problem is saved on the table as a small warning and never blocks a task.
// Issue text goes to `gh api --input <file>`, never on a command line (A15).
import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import path from "node:path";
import type { Database } from "better-sqlite3";
import { SEAT_IDS, type SeatId, type TableInfo, type TaskInfo } from "../../shared/types.js";
import { cutTo } from "../../shared/text.js";
import { getTable, listTables } from "../db/tables.js";
import { createTask, getTask, listTasks, updateTask } from "../db/tasks.js";
import type { EventBus } from "../events.js";
import { redactSecrets } from "../secrets.js";
import type { RunResult } from "../system/which.js";
import { githubText, withoutOwnFolders } from "./github-text.js";
import { ghSaid, rateLimited, usualTrouble, type GhRunner } from "./github.js";

export const ROUNDTABLE_LABEL = "roundtable";
export const MADE_BY = "Made with Roundtable";
/** The last line of an issue Roundtable opened. Issues from before the hidden mark have only this. */
const FOOTER = `${MADE_BY}. This issue closes by itself when the task is done.`;
/** Hidden in the issues Roundtable opens, so it never imports them back. */
const MARK = /^<!-- roundtable:task [\w-]+ -->\s*$/m;

/** Task numbers start over on every computer, so the mark also says when the task was made. */
const markOf = (task: TaskInfo) => `<!-- roundtable:task ${task.id}-${task.createdAt.replace(/\D/g, "")} -->`;

/** Did a Roundtable open this issue? Words that only quote one don't count. */
const isOurs = (body: string) => MARK.test(body) || body.split(/\r?\n/).some((l) => l.trim() === FOOTER);
/** On an issue some Roundtable took, so another one (a second computer, a second copy of the project) leaves it alone. */
export const TAKEN_LABEL = "roundtable:taken";
const LABELS: Record<string, { color: string; description: string }> = {
  [ROUNDTABLE_LABEL]: { color: "5b5bd6", description: "A task for Roundtable" },
  [TAKEN_LABEL]: { color: "c5c5f2", description: "A Roundtable has this task. Remove it to let another one take it" },
  "seat:claude": { color: "d97757", description: "Roundtable gives it to claude" },
  "seat:agy": { color: "4285f4", description: "Roundtable gives it to agy" },
  "seat:codex": { color: "10a37f", description: "Roundtable gives it to codex" },
};
/** Only people with a say in the repo can add tasks from GitHub. */
const TRUSTED = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);
const MAX_NEW_PER_PASS = 10;
/** Of an issue's text. A task's details hold 20,000 characters, and a line about the issue comes after it. */
const MAX_BODY = 19_500;

/** GitHub's answer to one request, when it said no. */
class GhError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
    /** GitHub asked for a break. */
    private readonly limited: boolean,
  ) {
    super(message);
  }
  /** About this one issue (deleted, moved, locked, a text it won't take), not about the connection or the sign-in. */
  get onlyThisOne(): boolean {
    return this.status !== null && [301, 400, 403, 404, 410, 422].includes(this.status) && !this.limited;
  }
}

type Json = Record<string, unknown>;
/** Notes a problem with one issue. Throws it on when it stops everything. */
type Skipped = (what: string, err: unknown) => void;
type LinkRow = { number: number; task_id: number | null; closed: number; url: string };
/** How long GitHub's answer about a project's name counts. */
const NAME_MS = 60 * 60_000;

export type IssueSyncOptions = {
  gh: GhRunner;
  /** Where request bodies are written for `gh api --input` (deleted right after). */
  dataDir: string;
  /** How often issues are imported. 0 = never by itself (tests). */
  intervalMs?: number;
  log?: (line: string) => void;
};

function parse(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

/** Without the full stop: the page puts one after it. */
function why(r: RunResult): string {
  if (r.timedOut) return "GitHub didn't answer in time";
  const usual = usualTrouble(r);
  if (usual) return usual.replace(/\.$/, "");
  return ghSaid(r).slice(0, 300);
}

function labelNames(labels: unknown): string[] {
  if (!Array.isArray(labels)) return [];
  return labels.map((l) => (typeof l === "string" ? l : l && typeof l === "object" && typeof (l as Json).name === "string" ? ((l as Json).name as string) : "").trim());
}

/** The seat a `seat:<seat>` label names, if any. */
export function seatFromLabels(labels: unknown): SeatId | null {
  for (const name of labelNames(labels)) {
    const m = /^seat:\s*(\w+)$/i.exec(name);
    const seat = m?.[1]?.toLowerCase();
    if (seat && (SEAT_IDS as readonly string[]).includes(seat)) return seat as SeatId;
  }
  return null;
}

/** The issue Roundtable opens for a task. */
export function issueBody(task: TaskInfo, folders: string[] = []): string {
  const parts = [githubText(redactSecrets(task.details.trim())) || "_No details._"];
  if (task.acceptance.length > 0) parts.push("**Done when**\n" + task.acceptance.map((a) => `- [ ] ${githubText(redactSecrets(a))}`).join("\n"));
  parts.push(`---\n${FOOTER}\n${markOf(task)}`);
  return withoutOwnFolders(parts.join("\n\n"), folders);
}

export class IssueSync {
  private readonly gh: GhRunner;
  private readonly dataDir: string;
  private readonly intervalMs: number;
  private readonly log: (line: string) => void;
  private readonly labelsReady = new Set<string>();
  private readonly running = new Map<number, Promise<void>>();
  /** The pass that runs after the one that is going, for everybody who asked meanwhile. */
  private readonly next = new Map<number, { importIssues: boolean; done: Promise<void> }>();
  /** After a failed pass, task changes don't call GitHub again for a while; the timer still retries. */
  private readonly failedAt = new Map<number, number>();
  /** What GitHub calls the project at an address, and when it said so. Null: there is none. */
  private readonly names = new Map<string, { name: string | null; at: number }>();
  private timer: NodeJS.Timeout | null = null;
  private unsubscribe: (() => void) | null = null;

  constructor(
    private readonly db: Database,
    private readonly bus: EventBus,
    opts: IssueSyncOptions,
  ) {
    this.gh = opts.gh;
    this.dataDir = opts.dataDir;
    this.intervalMs = opts.intervalMs ?? 180_000;
    this.log = opts.log ?? ((line) => console.log(line));
  }

  /** Imports every few minutes, and opens or closes issues soon after tasks change. */
  watch(): void {
    if (this.intervalMs > 0) {
      this.timer = setInterval(() => void this.syncAll(), this.intervalMs);
      this.timer.unref();
    }
    this.unsubscribe = this.bus.subscribe((e) => {
      if (e.type === "tasks") void this.sync(e.tableId, { importIssues: false });
    });
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  async syncAll(): Promise<void> {
    for (const table of listTables(this.db)) await this.sync(table.id);
  }

  /**
   * One pass for one table: labels, new issues, closed issues, then (unless told
   * not to) imported ones. Never throws. A pass asked for while one runs runs once after
   * it, and who asked waits for that one.
   */
  sync(tableId: number, opts: { importIssues?: boolean } = {}): Promise<void> {
    const importIssues = opts.importIssues !== false;
    const running = this.running.get(tableId);
    let next = this.next.get(tableId);
    if (!running && !next) return this.start(tableId, importIssues);
    if (!next) {
      const mine = { importIssues, done: Promise.resolve() };
      mine.done = (running ?? Promise.resolve()).catch(() => undefined).then(() => {
        this.next.delete(tableId);
        return this.start(tableId, mine.importIssues);
      });
      this.next.set(tableId, (next = mine));
    }
    next.importIssues ||= importIssues;
    return next.done;
  }

  private start(tableId: number, importIssues: boolean): Promise<void> {
    const pass = this.pass(tableId, importIssues).finally(() => this.running.delete(tableId));
    this.running.set(tableId, pass);
    return pass;
  }

  private async pass(tableId: number, importIssues: boolean): Promise<void> {
    const table = getTable(this.db, tableId);
    if (!table || !table.issuesSync || !table.githubRepo || !this.gh) return;
    if (!importIssues && Date.now() - (this.failedAt.get(tableId) ?? 0) < 5 * 60_000) return;
    let error: string | null = null;
    let changed = false;
    // One issue GitHub says no to is named in the warning, and the others go on.
    const skipped = (what: string, err: unknown) => {
      if (!(err instanceof GhError) || !err.onlyThisOne) throw err;
      error ??= `${what}: ${err.message}`;
    };
    try {
      await this.ensureLabels(table);
      changed = (await this.openIssues(table, skipped)) || changed;
      await this.closeIssues(table, skipped);
      if (importIssues) changed = (await this.importIssues(table, skipped)) || changed;
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    }
    if (error) this.failedAt.set(tableId, Date.now());
    else this.failedAt.delete(tableId);
    if (error !== table.issuesError) {
      this.db.prepare("UPDATE tables SET issues_error = ? WHERE id = ?").run(error, tableId);
      this.bus.publish({ type: "table", tableId });
      if (error) this.log(`GitHub Issues sync for ${table.name}: ${error}`);
    }
    if (changed) this.bus.publish({ type: "tasks", tableId });
  }

  /** Is the sync still on for this project? You can turn it off, or move the project, while GitHub answers. */
  private wanted(table: TableInfo): boolean {
    const now = getTable(this.db, table.id);
    return now?.issuesSync === true && now.githubRepo === table.githubRepo;
  }

  private async gh_(table: TableInfo, args: string[]): Promise<unknown> {
    if (!this.gh) throw new Error("The GitHub CLI isn't installed");
    const r = await this.gh(args, table.path);
    if (r.code !== 0) throw new GhError(why(r), Number(/\bHTTP (\d{3})\b/.exec(`${r.stderr}\n${r.stdout}`)?.[1] ?? 0) || null, rateLimited(r));
    return parse(r.stdout);
  }

  /** Sends a JSON body through a file, then deletes the file. */
  private async ghBody(table: TableInfo, method: string, endpoint: string, body: Json): Promise<unknown> {
    const dir = path.join(this.dataDir, "tmp");
    mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `issue-${randomBytes(6).toString("hex")}.json`);
    writeFileSync(file, JSON.stringify(body), "utf8");
    try {
      return await this.gh_(table, ["api", "-X", method, endpoint, "--input", file]);
    } finally {
      // A virus scanner can still have it open. GitHub has the answer by then, so that is no failure.
      await rm(file, { force: true, maxRetries: 3 }).catch(() => undefined);
    }
  }

  private async ensureLabels(table: TableInfo): Promise<void> {
    const repo = table.githubRepo as string;
    if (this.labelsReady.has(repo)) return;
    const have = await this.gh_(table, ["api", `repos/${repo}/labels?per_page=100`]);
    const names = new Set(Array.isArray(have) ? have.map((l) => String((l as Json).name).toLowerCase()) : []);
    for (const [name, label] of Object.entries(LABELS)) {
      if (names.has(name)) continue;
      await this.ghBody(table, "POST", `repos/${repo}/labels`, { name, ...label }).catch((err: unknown) => {
        // It exists: a project can have more labels than the 100 GitHub lists at once.
        if (!(err instanceof GhError) || err.status !== 422) throw err;
      });
    }
    this.labelsReady.add(repo);
  }

  /** Every labeled issue that matches, page by page. Never a part of the list: that would read as "the others are gone". */
  private async labeled(table: TableInfo, filter: string): Promise<Json[]> {
    const all = new Map<unknown, Json>();
    for (let page = 1; ; page++) {
      const list = await this.gh_(table, ["api", `repos/${table.githubRepo}/issues?labels=${ROUNDTABLE_LABEL}&${filter}&per_page=100${page > 1 ? `&page=${page}` : ""}`]);
      if (!Array.isArray(list)) throw new Error("GitHub's list of issues couldn't be read");
      for (const item of list as Json[]) if (!all.has(item.number)) all.set(item.number, item);
      if (list.length < 100) return [...all.values()];
    }
  }

  /** Issues that are there although the answer never came: a slow line, or Roundtable was closed at that moment. */
  private async alreadyOpened(table: TableInfo, todo: TaskInfo[]): Promise<(task: TaskInfo) => { number: number; url: string } | null> {
    // A day earlier, because this computer's clock can be off.
    const since = new Date(Math.min(...todo.map((t) => Date.parse(t.createdAt))) - 24 * 60 * 60_000).toISOString();
    const list = await this.labeled(table, `state=all&since=${since}`);
    return (task) => {
      const found = list.find((i) => typeof i.body === "string" && i.body.includes(markOf(task)) && !i.pull_request);
      return found && typeof found.number === "number" && typeof found.html_url === "string" ? { number: found.number, url: found.html_url } : null;
    };
  }

  private async openIssues(table: TableInfo, skipped: Skipped): Promise<boolean> {
    const since = (this.db.prepare("SELECT issues_since FROM tables WHERE id = ?").get(table.id) as { issues_since: string | null }).issues_since;
    if (!since) {
      // A table connected after migration 008: start from now.
      this.db.prepare("UPDATE tables SET issues_since = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?").run(table.id);
      return false;
    }
    const todo = listTasks(this.db, table.id).filter((t) => !t.issueUrl && !t.chairFills && t.state !== "done" && t.createdAt >= since);
    if (todo.length === 0) return false;
    const there = await this.alreadyOpened(table, todo);
    let opened = 0;
    let refused = 0;
    for (const { id } of todo) {
      if (opened >= MAX_NEW_PER_PASS || refused >= MAX_NEW_PER_PASS || !this.wanted(table)) break;
      // As it is now: it can be changed, finished or deleted while GitHub makes the issues before it.
      const task = getTask(this.db, id);
      if (!task || task.issueUrl || task.chairFills || task.state === "done") continue;
      const known = there(task);
      if (known) {
        this.link(table.id, task.id, known.number, known.url, { imported: false, seat: task.seat });
        opened++;
        continue;
      }
      const labels = [ROUNDTABLE_LABEL, ...(task.seat ? [`seat:${task.seat}`] : [])];
      try {
        const got = (await this.ghBody(table, "POST", `repos/${table.githubRepo}/issues`, { title: githubText(cutTo(withoutOwnFolders(task.title, [table.path]), 250)), body: issueBody(task, [table.path]), labels })) as Json | null;
        const number = typeof got?.number === "number" ? got.number : null;
        const url = typeof got?.html_url === "string" ? got.html_url : null;
        if (number === null || !url) throw new Error("GitHub didn't say which issue it opened");
        this.link(table.id, task.id, number, url, { imported: false, seat: task.seat });
        opened++;
      } catch (err) {
        skipped(`No issue for task ${task.id}`, err);
        refused++;
      }
    }
    return opened > 0;
  }

  private async closeIssues(table: TableInfo, skipped: Skipped): Promise<void> {
    const rows = this.db
      .prepare("SELECT l.number, l.task_id, l.closed, l.url FROM issue_links l JOIN tasks t ON t.id = l.task_id WHERE l.table_id = ? AND l.closed = 0 AND t.state = 'done'")
      .all(table.id) as LinkRow[];
    for (const row of rows) {
      if (!this.wanted(table)) return;
      // Opened when this was another project: here, the number is another issue.
      if (!(await this.isHere(table, row.url))) continue;
      const task = listTasks(this.db, table.id).find((t) => t.id === row.task_id);
      let gone = false;
      const text = !task?.prUrl ? "Done in Roundtable." : task.prState === "merged" ? `Done in ${task.prUrl}` : `Marked done in Roundtable. Its pull request: ${task.prUrl}`;
      try {
        await this.ghBody(table, "PATCH", `repos/${table.githubRepo}/issues/${row.number}`, { state: "closed", state_reason: "completed" });
      } catch (err) {
        if (!(await this.issueGone(table, err))) {
          skipped(`Issue #${row.number} couldn't be closed`, err);
          continue;
        }
        gone = true;
      }
      // Saved before the comment: everybody who follows the issue gets an e-mail for each one.
      this.db.prepare("UPDATE issue_links SET closed = 1 WHERE table_id = ? AND number = ?").run(table.id, row.number);
      if (gone) continue;
      try {
        await this.ghBody(table, "POST", `repos/${table.githubRepo}/issues/${row.number}/comments`, { body: text });
      } catch (err) {
        skipped(`Issue #${row.number} is closed, but the comment couldn't be written`, err);
      }
    }
  }

  /** Is this issue one of the table's project, maybe from before that got a new name on GitHub? */
  private async isHere(table: TableInfo, url: string): Promise<boolean> {
    const repo = /^https:\/\/github\.com\/([^/]+\/[^/]+)\//i.exec(url)?.[1] ?? "";
    if (repo.toLowerCase() === table.githubRepo?.toLowerCase()) return true;
    const was = await this.nameOf(table, repo);
    return was !== null && was === (await this.nameOf(table, table.githubRepo ?? ""));
  }

  private async nameOf(table: TableInfo, repo: string): Promise<string | null> {
    const known = this.names.get(repo);
    if (known && Date.now() - known.at < NAME_MS) return known.name;
    const got = await this.gh_(table, ["api", `repos/${repo}`]).catch((err: unknown) => {
      if (err instanceof GhError && err.status === 404) return null;
      throw err;
    });
    const name = got && typeof (got as Json).full_name === "string" ? ((got as Json).full_name as string) : null;
    this.names.set(repo, { name, at: Date.now() });
    return name;
  }

  /** The issue was deleted, so there is nothing left to close. GitHub also says "not found" about a whole project you can't see, and "gone" while Issues are off for the project. */
  private async issueGone(table: TableInfo, err: unknown): Promise<boolean> {
    if (!(err instanceof GhError)) return false;
    if (err.status === 410) return !/disabled/i.test(err.message);
    return err.status === 404 && (await this.gh_(table, ["api", `repos/${table.githubRepo}`]).then(() => true, () => false));
  }

  private async importIssues(table: TableInfo, skipped: Skipped): Promise<boolean> {
    const list = await this.labeled(table, "state=open");
    const known = new Map((this.db.prepare("SELECT number, task_id, url, seat_label FROM issue_links WHERE table_id = ?").all(table.id) as { number: number; task_id: number | null; url: string; seat_label: string | null }[]).map((r) => [r.number, r]));
    let changed = false;
    let strangers = 0;
    for (const item of list) {
      if (!this.wanted(table)) return changed;
      const number = typeof item.number === "number" ? item.number : null;
      const url = typeof item.html_url === "string" ? item.html_url : null;
      if (number === null || !url || item.pull_request) continue;
      const seat = seatFromLabels(item.labels);
      const enabled = seat ? table.seats.find((s) => s.seat === seat)?.enabled === true : false;
      const link = known.get(number);
      if (link && (link.url.toLowerCase() === url.toLowerCase() || (await this.isHere(table, link.url)))) {
        if (link.seat_label === seat) continue;
        this.db.prepare("UPDATE issue_links SET seat_label = ? WHERE table_id = ? AND number = ?").run(seat, table.id, number);
        // Its text is the task's own business by now, but a new seat label still gives a waiting task its AI.
        const task = link.task_id === null ? null : getTask(this.db, link.task_id);
        if (!enabled || !task || task.state !== "todo" || task.seat !== null || task.chairFills) continue;
        updateTask(this.db, task.id, { seat, queued: true });
        changed = true;
        continue;
      }
      const body = typeof item.body === "string" ? item.body : "";
      if (isOurs(body)) continue;
      if (!TRUSTED.has(String(item.author_association))) {
        strangers++;
        continue;
      }
      const marked = labelNames(item.labels).some((n) => n.toLowerCase() === TAKEN_LABEL);
      if ((marked && !this.marking().includes(url)) || this.knownElsewhere(table.id, url)) continue;
      try {
        this.setMarking(url, true);
        if (!marked) await this.ghBody(table, "POST", `repos/${table.githubRepo}/issues/${number}/labels`, { labels: [TAKEN_LABEL] });
      } catch (err) {
        if (err instanceof GhError && err.onlyThisOne) this.setMarking(url, false);
        skipped(`Issue #${number} couldn't be marked as taken`, err);
        continue;
      }
      const title = cutTo(redactSecrets(String(item.title ?? "")).trim(), 200) || `Issue #${number}`;
      const text = redactSecrets(body.trim());
      const cut = text.length > MAX_BODY ? "\n\n[The issue goes on. A task can't hold more, so read the rest on GitHub.]" : "";
      const details = `${text.slice(0, MAX_BODY)}${cut}\n\nFrom GitHub issue #${number}.`.trim();
      this.db.transaction(() => {
        const task = createTask(this.db, { tableId: table.id, title, details, seat: enabled ? seat : null, acceptance: [], dependsOn: [] });
        // With a seat label it starts by itself, like an "@seat" quick task.
        if (enabled) updateTask(this.db, task.id, { queued: true });
        this.link(table.id, task.id, number, url, { imported: true, seat });
        this.setMarking(url, false);
      })();
      changed = true;
    }
    if (strangers !== table.issuesSkipped) {
      this.db.prepare("UPDATE tables SET issues_skipped = ? WHERE id = ?").run(strangers, table.id);
      this.bus.publish({ type: "table", tableId: table.id });
    }
    return changed;
  }

  /** Issues this Roundtable began to mark as taken: when GitHub's answer never comes, the mark is still its own. */
  private marking(): string[] {
    const row = this.db.prepare("SELECT value FROM settings WHERE key = 'issues.marking'").get() as { value: string } | undefined;
    return row ? (JSON.parse(row.value) as string[]) : [];
  }

  private setMarking(url: string, on: boolean): void {
    const urls = [...this.marking().filter((u) => u !== url), ...(on ? [url] : [])];
    this.db.prepare("INSERT INTO settings (key, value) VALUES ('issues.marking', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify(urls));
  }

  /** Another table here (a second copy of the same project) has this issue already. */
  private knownElsewhere(tableId: number, url: string): boolean {
    return this.db.prepare("SELECT 1 FROM issue_links WHERE table_id <> ? AND url = ? COLLATE NOCASE").get(tableId, url) !== undefined;
  }

  private link(tableId: number, taskId: number, number: number, url: string, o: { imported: boolean; seat: string | null }): void {
    this.db.transaction(() => {
      // The task can be deleted while GitHub answers: then the issue is known, but belongs to no task.
      const there = this.db.prepare("SELECT 1 FROM tasks WHERE id = ?").get(taskId) !== undefined;
      this.db.prepare("INSERT OR REPLACE INTO issue_links (table_id, number, task_id, url, imported, seat_label) VALUES (?, ?, ?, ?, ?, ?)").run(tableId, number, there ? taskId : null, url, o.imported ? 1 : 0, o.seat);
      this.db.prepare("UPDATE tasks SET issue_number = ?, issue_url = ? WHERE id = ?").run(number, url, taskId);
    })();
  }
}
