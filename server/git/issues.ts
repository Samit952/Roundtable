// GitHub Issues sync (A12): open an issue for each new task, close it with a
// link to the PR when the task is done, and import issues labeled
// `roundtable` (with an optional `seat:<seat>` label) as tasks. Best-effort:
// a problem is saved on the table as a small warning and never blocks a task.
// Issue text goes to `gh api --input <file>`, never on a command line (A15).
import { randomBytes } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Database } from "better-sqlite3";
import { SEAT_IDS, type SeatId, type TableInfo, type TaskInfo } from "../../shared/types.js";
import { getTable, listTables } from "../db/tables.js";
import { createTask, listTasks, updateTask } from "../db/tasks.js";
import type { EventBus } from "../events.js";
import { redactSecrets } from "../secrets.js";
import type { RunResult } from "../system/which.js";
import type { GhRunner } from "./github.js";

export const ROUNDTABLE_LABEL = "roundtable";
/** The line Roundtable puts in the issues it opens, so it never imports them back. */
export const MADE_BY = "Made with Roundtable";
const LABEL_COLORS: Record<string, string> = { roundtable: "5b5bd6", "seat:claude": "d97757", "seat:agy": "4285f4", "seat:codex": "10a37f" };
/** Only people with a say in the repo can add tasks from GitHub. */
const TRUSTED = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);
const MAX_NEW_PER_PASS = 10;

type Json = Record<string, unknown>;
type LinkRow = { number: number; task_id: number | null; closed: number; url: string };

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

function why(r: RunResult): string {
  if (r.timedOut) return "GitHub didn't answer in time";
  if (r.error) return r.error;
  const text = redactSecrets((r.stderr || r.stdout).trim()).split(/\r?\n/).slice(-1)[0] ?? "";
  return text.slice(0, 200) || `gh exited with code ${r.code}`;
}

/** The seat a `seat:<seat>` label names, if any. */
export function seatFromLabels(labels: unknown): SeatId | null {
  if (!Array.isArray(labels)) return null;
  for (const l of labels) {
    const name = typeof l === "string" ? l : l && typeof l === "object" && typeof (l as Json).name === "string" ? ((l as Json).name as string) : "";
    const m = /^seat:\s*(\w+)$/i.exec(name.trim());
    const seat = m?.[1]?.toLowerCase();
    if (seat && (SEAT_IDS as readonly string[]).includes(seat)) return seat as SeatId;
  }
  return null;
}

/** The issue Roundtable opens for a task. */
export function issueBody(task: TaskInfo): string {
  const parts = [redactSecrets(task.details.trim()).slice(0, 6000) || "_No details._"];
  if (task.acceptance.length > 0) parts.push("**Done when**\n" + task.acceptance.map((a) => `- [ ] ${redactSecrets(a)}`).join("\n"));
  parts.push(`---\n${MADE_BY}. This issue closes by itself when the task is done.`);
  return parts.join("\n\n");
}

export class IssueSync {
  private readonly gh: GhRunner;
  private readonly dataDir: string;
  private readonly intervalMs: number;
  private readonly log: (line: string) => void;
  private readonly labelsReady = new Set<string>();
  private readonly busy = new Set<number>();
  private readonly again = new Set<number>();
  /** After a failed pass, task changes don't call GitHub again for a while; the timer still retries. */
  private readonly failedAt = new Map<number, number>();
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
   * not to) imported ones. Never throws. A pass asked for while one runs runs once after it.
   */
  async sync(tableId: number, opts: { importIssues?: boolean } = {}): Promise<void> {
    const table = getTable(this.db, tableId);
    if (!table || !table.issuesSync || !table.githubRepo || !this.gh) return;
    if (opts.importIssues === false && Date.now() - (this.failedAt.get(tableId) ?? 0) < 5 * 60_000) return;
    if (this.busy.has(tableId)) {
      this.again.add(tableId);
      return;
    }
    this.busy.add(tableId);
    let error: string | null = null;
    let changed = false;
    try {
      await this.ensureLabels(table);
      changed = (await this.openIssues(table)) || changed;
      changed = (await this.closeIssues(table)) || changed;
      if (opts.importIssues !== false) changed = (await this.importIssues(table)) || changed;
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    } finally {
      this.busy.delete(tableId);
    }
    if (error) this.failedAt.set(tableId, Date.now());
    else this.failedAt.delete(tableId);
    if (error !== table.issuesError) {
      this.db.prepare("UPDATE tables SET issues_error = ? WHERE id = ?").run(error, tableId);
      this.bus.publish({ type: "table", tableId });
      if (error) this.log(`GitHub Issues sync for ${table.name}: ${error}`);
    }
    if (changed) this.bus.publish({ type: "tasks", tableId });
    if (this.again.delete(tableId)) await this.sync(tableId, { importIssues: false });
  }

  private async gh_(table: TableInfo, args: string[]): Promise<unknown> {
    if (!this.gh) throw new Error("The GitHub CLI isn't installed");
    const r = await this.gh(args, table.path);
    if (r.code !== 0) throw new Error(why(r));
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
      rmSync(file, { force: true });
    }
  }

  private async ensureLabels(table: TableInfo): Promise<void> {
    const repo = table.githubRepo as string;
    if (this.labelsReady.has(repo)) return;
    const have = await this.gh_(table, ["api", `repos/${repo}/labels?per_page=100`]);
    const names = new Set(Array.isArray(have) ? have.map((l) => String((l as Json).name).toLowerCase()) : []);
    for (const [name, color] of Object.entries(LABEL_COLORS)) {
      if (names.has(name)) continue;
      await this.ghBody(table, "POST", `repos/${repo}/labels`, {
        name,
        color,
        description: name === ROUNDTABLE_LABEL ? "A task for Roundtable" : `Roundtable gives it to ${name.slice(5)}`,
      });
    }
    this.labelsReady.add(repo);
  }

  private async openIssues(table: TableInfo): Promise<boolean> {
    const since = (this.db.prepare("SELECT issues_since FROM tables WHERE id = ?").get(table.id) as { issues_since: string | null }).issues_since;
    if (!since) {
      // A table connected after migration 008: start from now.
      this.db.prepare("UPDATE tables SET issues_since = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?").run(table.id);
      return false;
    }
    const todo = listTasks(this.db, table.id)
      .filter((t) => !t.issueUrl && !t.chairFills && t.state !== "done" && t.createdAt >= since)
      .slice(0, MAX_NEW_PER_PASS);
    for (const task of todo) {
      const labels = [ROUNDTABLE_LABEL, ...(task.seat ? [`seat:${task.seat}`] : [])];
      const got = (await this.ghBody(table, "POST", `repos/${table.githubRepo}/issues`, { title: task.title.slice(0, 250), body: issueBody(task), labels })) as Json | null;
      const number = typeof got?.number === "number" ? got.number : null;
      const url = typeof got?.html_url === "string" ? got.html_url : null;
      if (number === null || !url) throw new Error("GitHub didn't say which issue it opened");
      this.link(table.id, task.id, number, url, false);
    }
    return todo.length > 0;
  }

  private async closeIssues(table: TableInfo): Promise<boolean> {
    const rows = this.db
      .prepare("SELECT l.number, l.task_id, l.closed, l.url FROM issue_links l JOIN tasks t ON t.id = l.task_id WHERE l.table_id = ? AND l.closed = 0 AND t.state = 'done'")
      .all(table.id) as LinkRow[];
    for (const row of rows) {
      // Opened when the project was at another address: this number is another issue here.
      if (!row.url.toLowerCase().startsWith(`https://github.com/${table.githubRepo}/`.toLowerCase())) continue;
      const task = listTasks(this.db, table.id).find((t) => t.id === row.task_id);
      const text = task?.prUrl ? `Done in ${task.prUrl}` : "Done in Roundtable.";
      await this.ghBody(table, "POST", `repos/${table.githubRepo}/issues/${row.number}/comments`, { body: text });
      await this.ghBody(table, "PATCH", `repos/${table.githubRepo}/issues/${row.number}`, { state: "closed", state_reason: "completed" });
      this.db.prepare("UPDATE issue_links SET closed = 1 WHERE table_id = ? AND number = ?").run(table.id, row.number);
    }
    return false; // closing changes nothing the page shows
  }

  private async importIssues(table: TableInfo): Promise<boolean> {
    const list = await this.gh_(table, ["api", `repos/${table.githubRepo}/issues?labels=${ROUNDTABLE_LABEL}&state=open&per_page=50`]);
    if (!Array.isArray(list)) return false;
    const known = new Set((this.db.prepare("SELECT number FROM issue_links WHERE table_id = ?").all(table.id) as { number: number }[]).map((r) => r.number));
    let added = 0;
    for (const item of list as Json[]) {
      const number = typeof item.number === "number" ? item.number : null;
      const url = typeof item.html_url === "string" ? item.html_url : null;
      if (number === null || !url || known.has(number) || item.pull_request) continue;
      const body = typeof item.body === "string" ? item.body : "";
      if (body.includes(MADE_BY)) continue; // one of ours whose link got lost
      if (!TRUSTED.has(String(item.author_association))) continue;
      const seat = seatFromLabels(item.labels);
      const enabled = seat ? table.seats.find((s) => s.seat === seat)?.enabled === true : false;
      const title = redactSecrets(String(item.title ?? "")).trim().slice(0, 200) || `Issue #${number}`;
      const details = `${redactSecrets(body.trim()).slice(0, 8000)}\n\nFrom GitHub issue #${number}.`.trim();
      const task = createTask(this.db, { tableId: table.id, title, details, seat: enabled ? seat : null, acceptance: [], dependsOn: [] });
      // With a seat label it starts by itself, like an "@seat" quick task.
      if (enabled) updateTask(this.db, task.id, { queued: true });
      this.link(table.id, task.id, number, url, true);
      added++;
    }
    return added > 0;
  }

  private link(tableId: number, taskId: number, number: number, url: string, imported: boolean): void {
    this.db.transaction(() => {
      // The task can be deleted while GitHub answers: then the issue is known, but belongs to no task.
      const there = this.db.prepare("SELECT 1 FROM tasks WHERE id = ?").get(taskId) !== undefined;
      this.db.prepare("INSERT OR REPLACE INTO issue_links (table_id, number, task_id, url, imported) VALUES (?, ?, ?, ?, ?)").run(tableId, number, there ? taskId : null, url, imported ? 1 : 0);
      this.db.prepare("UPDATE tasks SET issue_number = ?, issue_url = ? WHERE id = ?").run(number, url, taskId);
    })();
  }
}
