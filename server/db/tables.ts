// Queries for tables (connected projects) and their seats.
import path from "node:path";
import type { Database } from "better-sqlite3";
import { CHAIR_DEFAULTS, isEffort, isRoutingMode, type Effort, type RoutingMode } from "../../shared/models.js";
import { CHAIR_SEATS, LIMIT_RULES, SEAT_IDS, SEAT_INFO, type ChairSeat, type Checker, type LimitRule, type SeatConfig, type SeatConfigPatch, type SeatId, type TableInfo, type TaskInfo } from "../../shared/types.js";
import type { RepoInfo } from "../git/repo.js";

type TableRow = {
  id: number;
  name: string;
  path: string;
  github_repo: string | null;
  base_branch: string;
  chair_seat: string;
  max_rounds: number;
  plan_model: string;
  check_model: string;
  plan_effort: string | null;
  check_effort: string | null;
  routing_mode: string;
  check_command: string | null;
  install_first: number;
  claude_project: number;
  checker: string;
  auto_merge: number;
  limit_fallback: string;
  issues_sync: number;
  issues_error: string | null;
  github_error: string | null;
  issues_skipped: number;
  created_at: string;
};
type SeatRow = { seat: string; role: string; enabled: number; model: string | null; effort: string | null };

/** A saved limit rule, or null when the text isn't one. */
export function asLimitRule(s: string | null): LimitRule | null {
  return s !== null && (LIMIT_RULES as readonly string[]).includes(s) ? (s as LimitRule) : null;
}

function isChair(s: string): s is ChairSeat {
  return (CHAIR_SEATS as readonly string[]).includes(s);
}

function seatsFor(db: Database, tableId: number): SeatConfig[] {
  const rows = db.prepare("SELECT seat, role, enabled, model, effort FROM seats WHERE table_id = ?").all(tableId) as SeatRow[];
  // Always in A5 order.
  return SEAT_IDS.flatMap((id) => {
    const r = rows.find((row) => row.seat === id);
    return r ? [{ seat: id, role: r.role, enabled: r.enabled === 1, model: r.model || "auto", effort: r.effort || "auto" }] : [];
  });
}

/** What a project is called: its folder, or for a whole drive (which has no name) its GitHub name, or the drive. */
export function projectName(folder: string, githubRepo: string | null, names: Pick<typeof path, "basename"> = path): string {
  return names.basename(folder) || githubRepo?.split("/").pop() || folder;
}

function toInfo(db: Database, row: TableRow): TableInfo {
  return {
    id: row.id,
    name: row.name || projectName(row.path, row.github_repo),
    path: row.path,
    githubRepo: row.github_repo,
    baseBranch: row.base_branch,
    chairSeat: isChair(row.chair_seat) ? row.chair_seat : "claude",
    maxRounds: row.max_rounds,
    planModel: row.plan_model,
    checkModel: row.check_model,
    planEffort: isEffort(row.plan_effort) ? row.plan_effort : null,
    checkEffort: isEffort(row.check_effort) ? row.check_effort : null,
    routingMode: isRoutingMode(row.routing_mode) ? row.routing_mode : "balanced",
    checkCommand: row.check_command?.trim() ? row.check_command.trim() : null,
    installFirst: row.install_first === 1,
    claudeProject: row.claude_project === 1,
    checker: row.checker === "me" ? "me" : "chair",
    autoMerge: row.auto_merge === 1,
    limitFallback: asLimitRule(row.limit_fallback) ?? "ask",
    issuesSync: row.issues_sync === 1,
    issuesError: row.issues_error ?? null,
    issuesSkipped: row.issues_skipped ?? 0,
    githubError: row.github_error ?? null,
    createdAt: row.created_at,
    seats: seatsFor(db, row.id),
  };
}

export function listTables(db: Database): TableInfo[] {
  const rows = db.prepare("SELECT * FROM tables ORDER BY id").all() as TableRow[];
  return rows.map((r) => toInfo(db, r));
}

export function getTable(db: Database, id: number): TableInfo | null {
  const row = db.prepare("SELECT * FROM tables WHERE id = ?").get(id) as TableRow | undefined;
  return row ? toInfo(db, row) : null;
}

/** A task's table, with the base branch the task's own branch was made from. */
export function tableFor(db: Database, task: Pick<TaskInfo, "tableId" | "baseBranch">): TableInfo | null {
  const table = getTable(db, task.tableId);
  return table && task.baseBranch ? { ...table, baseBranch: task.baseBranch } : table;
}

/** The base branch of tasks that already started, once `from` is gone from GitHub (renamed or deleted). */
export function moveTaskBases(db: Database, tableId: number, from: string, to: string): void {
  db.prepare("UPDATE tasks SET base_branch = ? WHERE table_id = ? AND base_branch = ?").run(to, tableId, from);
}

/** Paths compare case-insensitively on Windows. */
function findByPath(db: Database, p: string): TableRow | undefined {
  const sql = process.platform === "win32" ? "SELECT * FROM tables WHERE path = ? COLLATE NOCASE" : "SELECT * FROM tables WHERE path = ?";
  return db.prepare(sql).get(p) as TableRow | undefined;
}

/** The table connected at this folder. */
export function tableAt(db: Database, folder: string): TableInfo | null {
  const row = findByPath(db, folder);
  return row ? toInfo(db, row) : null;
}

/** Nothing was ever done at this table: no task, note, chat or plan. */
export function emptyTable(db: Database, id: number): boolean {
  return ["tasks", "notes", "chat_messages", "plans", "issue_links"].every((t) => db.prepare(`SELECT 1 FROM ${t} WHERE table_id = ? LIMIT 1`).get(id) === undefined);
}

/** Gives a table its project's new folder. An empty table that is there already makes way. */
export function moveTable(db: Database, id: number, repo: RepoInfo, name: string): void {
  db.transaction(() => {
    const other = findByPath(db, repo.root);
    if (other && other.id !== id && emptyTable(db, other.id)) db.prepare("DELETE FROM tables WHERE id = ?").run(other.id);
    db.prepare("UPDATE tables SET path = ?, name = ? WHERE id = ?").run(repo.root, name, id);
    if (repo.githubRepo) setGithubRepo(db, id, repo.githubRepo);
    if (repo.baseFromRemote) followDefaultBranch(db, id, repo.baseBranch);
  })();
}

/**
 * Saves the GitHub address a project has now. Tasks made before that get no issues
 * there (issues_since), or every old one would be opened at once. A project's first
 * address leaves Issues sync and Auto-merge off: Settings only shows those switches once there is one. True when it changed.
 */
export function setGithubRepo(db: Database, id: number, githubRepo: string): boolean {
  return (
    db.prepare("UPDATE tables SET github_repo = ?, issues_error = NULL, issues_sync = CASE WHEN github_repo IS NULL THEN 0 ELSE issues_sync END, auto_merge = CASE WHEN github_repo IS NULL THEN 0 ELSE auto_merge END, issues_since = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ? AND github_repo IS NOT ?").run(githubRepo, id, githubRepo)
      .changes > 0
  );
}

/** Saves (or clears) why the project's pull requests can't be read. */
export function setGithubError(db: Database, id: number, why: string | null): void {
  db.prepare("UPDATE tables SET github_error = ? WHERE id = ?").run(why, id);
}

/** Follows GitHub's default branch, unless you picked the base branch yourself. True when it changed. */
export function followDefaultBranch(db: Database, id: number, branch: string): boolean {
  return db.prepare("UPDATE tables SET base_branch = ? WHERE id = ? AND base_picked = 0 AND base_branch <> ?").run(branch, id, branch).changes > 0;
}

/**
 * Saves a table and its five seats with the default roles from A5. GitHub Issues
 * sync starts off: it posts task text on GitHub, so you turn it on in Settings.
 * If the folder is already connected, returns that table, with what git says about it now.
 */
export function createTable(db: Database, repo: RepoInfo, name: string): { table: TableInfo; created: boolean } {
  const existing = findByPath(db, repo.root);
  if (existing) {
    if (repo.githubRepo) setGithubRepo(db, existing.id, repo.githubRepo);
    if (repo.baseFromRemote) followDefaultBranch(db, existing.id, repo.baseBranch);
    return { table: getTable(db, existing.id) ?? toInfo(db, existing), created: false };
  }

  const id = db.transaction(() => {
    const res = db
      .prepare("INSERT INTO tables (name, path, github_repo, base_branch, issues_sync, issues_since) VALUES (?, ?, ?, ?, 0, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))")
      .run(name, repo.root, repo.githubRepo, repo.baseBranch);
    const tableId = Number(res.lastInsertRowid);
    const insertSeat = db.prepare("INSERT INTO seats (table_id, seat, role, enabled) VALUES (?, ?, ?, ?)");
    for (const seat of SEAT_IDS) {
      const info = SEAT_INFO[seat];
      insertSeat.run(tableId, seat, info.defaultRole, info.enabledByDefault ? 1 : 0);
    }
    return tableId;
  })();
  const table = getTable(db, id);
  if (!table) throw new Error("Table vanished right after insert");
  return { table, created: true };
}

/** Sets the Chair, its planning model and/or seat roles. Returns null if the table doesn't exist. */
export function updateTable(
  db: Database,
  id: number,
  patch: {
    baseBranch?: string | undefined;
    chairSeat?: ChairSeat | undefined;
    seats?: (SeatConfig | SeatConfigPatch)[] | undefined;
    planModel?: string | undefined;
    checkModel?: string | undefined;
    planEffort?: Effort | null | undefined;
    checkEffort?: Effort | null | undefined;
    routingMode?: RoutingMode | undefined;
    checkCommand?: string | null | undefined;
    installFirst?: boolean | undefined;
    claudeProject?: boolean | undefined;
    checker?: Checker | undefined;
    maxRounds?: number | undefined;
    autoMerge?: boolean | undefined;
    limitFallback?: LimitRule | undefined;
    issuesSync?: boolean | undefined;
  },
): TableInfo | null {
  const before = getTable(db, id);
  if (!before) return null;
  db.transaction(() => {
    if (patch.baseBranch) db.prepare("UPDATE tables SET base_branch = ?, base_picked = 1 WHERE id = ?").run(patch.baseBranch, id);
    if (patch.chairSeat) {
      db.prepare("UPDATE tables SET chair_seat = ? WHERE id = ?").run(patch.chairSeat, id);
      // A new Chair seat can't use the old one's models: start from its defaults.
      if (patch.chairSeat !== before.chairSeat) {
        const d = CHAIR_DEFAULTS[patch.chairSeat];
        db.prepare("UPDATE tables SET plan_model = ?, check_model = ? WHERE id = ?").run(d.plan, d.check, id);
      }
    }
    if (patch.planModel) db.prepare("UPDATE tables SET plan_model = ? WHERE id = ?").run(patch.planModel, id);
    if (patch.checkModel) db.prepare("UPDATE tables SET check_model = ? WHERE id = ?").run(patch.checkModel, id);
    if (patch.planEffort !== undefined) db.prepare("UPDATE tables SET plan_effort = ? WHERE id = ?").run(patch.planEffort, id);
    if (patch.checkEffort !== undefined) db.prepare("UPDATE tables SET check_effort = ? WHERE id = ?").run(patch.checkEffort, id);
    if (patch.routingMode) db.prepare("UPDATE tables SET routing_mode = ? WHERE id = ?").run(patch.routingMode, id);
    if (patch.checkCommand !== undefined) db.prepare("UPDATE tables SET check_command = ? WHERE id = ?").run(patch.checkCommand?.trim() || null, id);
    if (patch.installFirst !== undefined) db.prepare("UPDATE tables SET install_first = ? WHERE id = ?").run(patch.installFirst ? 1 : 0, id);
    if (patch.claudeProject !== undefined) db.prepare("UPDATE tables SET claude_project = ? WHERE id = ?").run(patch.claudeProject ? 1 : 0, id);
    if (patch.checker) db.prepare("UPDATE tables SET checker = ? WHERE id = ?").run(patch.checker, id);
    if (patch.autoMerge !== undefined) db.prepare("UPDATE tables SET auto_merge = ? WHERE id = ?").run(patch.autoMerge ? 1 : 0, id);
    if (patch.limitFallback) db.prepare("UPDATE tables SET limit_fallback = ? WHERE id = ?").run(patch.limitFallback, id);
    if (patch.issuesSync !== undefined) {
      // Turning it back on doesn't open issues for every task made while it was off.
      db.prepare(`UPDATE tables SET issues_sync = ?, issues_error = NULL, issues_since = CASE WHEN ? = 1 AND issues_sync = 0 THEN strftime('%Y-%m-%dT%H:%M:%fZ', 'now') ELSE issues_since END WHERE id = ?`).run(patch.issuesSync ? 1 : 0, patch.issuesSync ? 1 : 0, id);
    }
    if (patch.maxRounds !== undefined) db.prepare("UPDATE tables SET max_rounds = ? WHERE id = ?").run(patch.maxRounds, id);
    if (patch.seats) {
      const upd = db.prepare("UPDATE seats SET role = ?, enabled = ?, model = COALESCE(?, model), effort = COALESCE(?, effort) WHERE table_id = ? AND seat = ?");
      for (const s of patch.seats) upd.run(s.role, s.enabled ? 1 : 0, s.model ?? null, s.effort ?? null, id, s.seat satisfies SeatId);
    }
  })();
  return getTable(db, id);
}
