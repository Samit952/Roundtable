// Queries for tables (connected projects) and their seats.
import type { Database } from "better-sqlite3";
import { CHAIR_SEATS, LIMIT_RULES, SEAT_IDS, SEAT_INFO, type ChairSeat, type Checker, type LimitRule, type PlanModel, type SeatConfig, type SeatId, type TableInfo } from "../../shared/types.js";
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
  check_command: string | null;
  install_first: number;
  checker: string;
  auto_merge: number;
  limit_fallback: string;
  issues_sync: number;
  issues_error: string | null;
  created_at: string;
};
type SeatRow = { seat: string; role: string; enabled: number };

/** A saved limit rule, or null when the text isn't one. */
export function asLimitRule(s: string | null): LimitRule | null {
  return s !== null && (LIMIT_RULES as readonly string[]).includes(s) ? (s as LimitRule) : null;
}

function isChair(s: string): s is ChairSeat {
  return (CHAIR_SEATS as readonly string[]).includes(s);
}

function seatsFor(db: Database, tableId: number): SeatConfig[] {
  const rows = db.prepare("SELECT seat, role, enabled FROM seats WHERE table_id = ?").all(tableId) as SeatRow[];
  // Always in A5 order.
  return SEAT_IDS.flatMap((id) => {
    const r = rows.find((row) => row.seat === id);
    return r ? [{ seat: id, role: r.role, enabled: r.enabled === 1 }] : [];
  });
}

function toInfo(db: Database, row: TableRow): TableInfo {
  return {
    id: row.id,
    name: row.name,
    path: row.path,
    githubRepo: row.github_repo,
    baseBranch: row.base_branch,
    chairSeat: isChair(row.chair_seat) ? row.chair_seat : "claude",
    maxRounds: row.max_rounds,
    planModel: row.plan_model,
    checkModel: row.check_model,
    checkCommand: row.check_command?.trim() ? row.check_command.trim() : null,
    installFirst: row.install_first === 1,
    checker: row.checker === "me" ? "me" : "chair",
    autoMerge: row.auto_merge === 1,
    limitFallback: asLimitRule(row.limit_fallback) ?? "ask",
    issuesSync: row.issues_sync === 1,
    issuesError: row.issues_error ?? null,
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

/** Paths compare case-insensitively on Windows. */
function findByPath(db: Database, p: string): TableRow | undefined {
  const sql = process.platform === "win32" ? "SELECT * FROM tables WHERE path = ? COLLATE NOCASE" : "SELECT * FROM tables WHERE path = ?";
  return db.prepare(sql).get(p) as TableRow | undefined;
}

/**
 * Saves a table and its five seats with the default roles from A5.
 * If the folder is already connected, returns that table instead.
 */
export function createTable(db: Database, repo: RepoInfo, name: string): { table: TableInfo; created: boolean } {
  const existing = findByPath(db, repo.root);
  if (existing) return { table: toInfo(db, existing), created: false };

  const id = db.transaction(() => {
    const res = db
      .prepare("INSERT INTO tables (name, path, github_repo, base_branch, issues_since) VALUES (?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))")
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
    chairSeat?: ChairSeat | undefined;
    seats?: SeatConfig[] | undefined;
    planModel?: PlanModel | undefined;
    checkModel?: PlanModel | undefined;
    checkCommand?: string | null | undefined;
    installFirst?: boolean | undefined;
    checker?: Checker | undefined;
    maxRounds?: number | undefined;
    autoMerge?: boolean | undefined;
    limitFallback?: LimitRule | undefined;
    issuesSync?: boolean | undefined;
  },
): TableInfo | null {
  if (!getTable(db, id)) return null;
  db.transaction(() => {
    if (patch.chairSeat) db.prepare("UPDATE tables SET chair_seat = ? WHERE id = ?").run(patch.chairSeat, id);
    if (patch.planModel) db.prepare("UPDATE tables SET plan_model = ? WHERE id = ?").run(patch.planModel, id);
    if (patch.checkModel) db.prepare("UPDATE tables SET check_model = ? WHERE id = ?").run(patch.checkModel, id);
    if (patch.checkCommand !== undefined) db.prepare("UPDATE tables SET check_command = ? WHERE id = ?").run(patch.checkCommand?.trim() || null, id);
    if (patch.installFirst !== undefined) db.prepare("UPDATE tables SET install_first = ? WHERE id = ?").run(patch.installFirst ? 1 : 0, id);
    if (patch.checker) db.prepare("UPDATE tables SET checker = ? WHERE id = ?").run(patch.checker, id);
    if (patch.autoMerge !== undefined) db.prepare("UPDATE tables SET auto_merge = ? WHERE id = ?").run(patch.autoMerge ? 1 : 0, id);
    if (patch.limitFallback) db.prepare("UPDATE tables SET limit_fallback = ? WHERE id = ?").run(patch.limitFallback, id);
    if (patch.issuesSync !== undefined) {
      // Turning it back on doesn't open issues for every task made while it was off.
      db.prepare(`UPDATE tables SET issues_sync = ?, issues_error = NULL, issues_since = CASE WHEN ? = 1 AND issues_sync = 0 THEN strftime('%Y-%m-%dT%H:%M:%fZ', 'now') ELSE issues_since END WHERE id = ?`).run(patch.issuesSync ? 1 : 0, patch.issuesSync ? 1 : 0, id);
    }
    if (patch.maxRounds !== undefined) db.prepare("UPDATE tables SET max_rounds = ? WHERE id = ?").run(patch.maxRounds, id);
    if (patch.seats) {
      const upd = db.prepare("UPDATE seats SET role = ?, enabled = ? WHERE table_id = ? AND seat = ?");
      for (const s of patch.seats) upd.run(s.role, s.enabled ? 1 : 0, id, s.seat satisfies SeatId);
    }
  })();
  return getTable(db, id);
}
