// Queries for the Chair's plans and the chat thread (Step 5).
import type { Database } from "better-sqlite3";
import { redactSecrets } from "../secrets.js";
import { SEAT_IDS, seatLabel, type ChatMessage, type FillPlan, type Plan, type PlanInfo, type PlanStatus, type RetiredSeatId, type SeatId } from "../../shared/types.js";

type PlanRow = {
  id: number;
  table_id: number;
  kind: string;
  goal: string;
  seat: string;
  model: string | null;
  status: string;
  draft: string | null;
  error: string | null;
  created_at: string;
  updated_at: string;
};

type MessageRow = {
  id: number;
  table_id: number;
  role: string;
  text: string;
  plan_id: number | null;
  task_id: number | null;
  created_at: string;
};

const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";
const STATUSES: readonly PlanStatus[] = ["planning", "ready", "approved", "cancelled", "failed"];

function parseDraft(json: string | null): unknown {
  if (json === null) return null;
  try {
    return JSON.parse(json) as unknown;
  } catch {
    return null;
  }
}

/** Who does the work of an AI that Roundtable no longer has (migration 006 moved the tasks, not the plans). */
const TAKES_OVER: Record<RetiredSeatId, SeatId> = { "agy-app": "agy", "gemini-app": "agy", chatgpt: "codex" };

/** Drafts are validated before they are saved, but an older version may have saved this one, with an AI that is gone. */
function withSeatsOfToday<P extends Plan | FillPlan>(draft: P | null): P | null {
  if (!Array.isArray(draft?.tasks)) return null;
  const tasks = draft.tasks.map((t) => {
    if ((SEAT_IDS as readonly string[]).includes(t.seat)) return t;
    const old = t.seat as string as RetiredSeatId;
    const now = { ...t, seat: TAKES_OVER[old] ?? "claude", why_this_seat: `Planned for the ${seatLabel(old)}, which Roundtable no longer uses.` };
    // Picked for the old one.
    delete now.model;
    delete now.effort;
    delete now.route;
    return now;
  });
  return { ...draft, tasks } as P;
}

function toPlan(r: PlanRow): PlanInfo {
  const base = {
    id: r.id,
    tableId: r.table_id,
    goal: r.goal,
    seat: ((SEAT_IDS as readonly string[]).includes(r.seat) ? r.seat : "claude") as SeatId,
    model: r.model,
    status: (STATUSES as readonly string[]).includes(r.status) ? (r.status as PlanStatus) : "failed",
    error: r.error,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
  return r.kind === "fill"
    ? { ...base, kind: "fill", draft: withSeatsOfToday(parseDraft(r.draft) as FillPlan | null) }
    : { ...base, kind: "goal", draft: withSeatsOfToday(parseDraft(r.draft) as Plan | null) };
}

export function createPlan(db: Database, p: { tableId: number; kind: PlanInfo["kind"]; goal: string; seat: SeatId; model: string }): PlanInfo {
  const res = db.prepare("INSERT INTO plans (table_id, kind, goal, seat, model) VALUES (?, ?, ?, ?, ?)").run(p.tableId, p.kind, redactSecrets(p.goal), p.seat, p.model);
  const plan = getPlan(db, Number(res.lastInsertRowid));
  if (!plan) throw new Error("Plan vanished right after insert");
  return plan;
}

export function getPlan(db: Database, id: number): PlanInfo | null {
  const row = db.prepare("SELECT * FROM plans WHERE id = ?").get(id) as PlanRow | undefined;
  return row ? toPlan(row) : null;
}

/** Open plans (planning or waiting for approval) plus the ones in `ids`, oldest first. */
export function plansFor(db: Database, tableId: number, ids: number[]): PlanInfo[] {
  const rows = db.prepare("SELECT * FROM plans WHERE table_id = ? ORDER BY id").all(tableId) as PlanRow[];
  const wanted = new Set(ids);
  return rows.filter((r) => r.status === "planning" || r.status === "ready" || wanted.has(r.id)).map(toPlan);
}

/**
 * Moves a plan from one status to the next, only if it is still in `from`.
 * Two tabs, a double click, or a late answer can't move it twice.
 */
export function movePlan(
  db: Database,
  id: number,
  from: PlanStatus,
  to: PlanStatus,
  extra: { draft?: Plan | FillPlan; error?: string } = {},
): boolean {
  const sets = [`status = ?`, `updated_at = ${NOW}`];
  const values: unknown[] = [to];
  if (extra.draft !== undefined) {
    sets.push("draft = ?");
    values.push(JSON.stringify(extra.draft));
  }
  if (extra.error !== undefined) {
    sets.push("error = ?");
    values.push(extra.error);
  }
  return db.prepare(`UPDATE plans SET ${sets.join(", ")} WHERE id = ? AND status = ?`).run(...values, id, from).changes > 0;
}

/** Plans still marked planning (after a restart, nobody is working on them). */
export function planningPlans(db: Database): PlanInfo[] {
  return (db.prepare("SELECT * FROM plans WHERE status = 'planning'").all() as PlanRow[]).map(toPlan);
}

/** Task ids inside open fill plans at a table: those are already with the Chair. */
export function tasksInOpenFills(db: Database, tableId: number): Set<number> {
  const rows = db
    .prepare("SELECT goal, draft, status FROM plans WHERE table_id = ? AND kind = 'fill' AND status IN ('planning', 'ready')")
    .all(tableId) as { goal: string; draft: string | null }[];
  const ids = new Set<number>();
  for (const r of rows) {
    const draft = parseDraft(r.draft) as FillPlan | null;
    for (const t of draft?.tasks ?? []) ids.add(t.id);
    // While planning there is no draft yet; the goal line lists the ids ("#4, #7").
    for (const m of r.goal.matchAll(/#(\d+)/g)) ids.add(Number(m[1]));
  }
  return ids;
}

// ---- Chat ----

function toMessage(r: MessageRow): ChatMessage {
  return {
    id: r.id,
    tableId: r.table_id,
    role: r.role === "user" ? "user" : "chair",
    text: r.text,
    planId: r.plan_id,
    taskId: r.task_id,
    createdAt: r.created_at,
  };
}

export function addMessage(
  db: Database,
  m: { tableId: number; role: ChatMessage["role"]; text: string; planId?: number | null; taskId?: number | null },
): ChatMessage {
  const res = db
    .prepare("INSERT INTO chat_messages (table_id, role, text, plan_id, task_id) VALUES (?, ?, ?, ?, ?)")
    .run(m.tableId, m.role, m.text, m.planId ?? null, m.taskId ?? null);
  const row = db.prepare("SELECT * FROM chat_messages WHERE id = ?").get(res.lastInsertRowid) as MessageRow;
  return toMessage(row);
}

/** The latest messages at a table, oldest first. */
export function latestMessages(db: Database, tableId: number, limit = 60): ChatMessage[] {
  const rows = db.prepare("SELECT * FROM chat_messages WHERE table_id = ? ORDER BY id DESC LIMIT ?").all(tableId, limit) as MessageRow[];
  return rows.reverse().map(toMessage);
}
