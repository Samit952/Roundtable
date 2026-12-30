// Lays tasks out for the workflow graph: a task's column is the length of the
// longest chain of tasks it waits for, so every edge points rightwards.
import type { TaskInfo } from "../../shared/types.ts";

export const NODE_W = 248;
export const NODE_H = 120;
export const COL_GAP = 72;
export const ROW_GAP = 24;
/** Between the table's own boxes and a plan's. */
export const PLAN_GAP = ROW_GAP * 3;

/** The free pixels of the map's frame. */
export type Frame = { width: number; height: number };

export type Placed = { id: number; rank: number; row: number; x: number; y: number };

/** Rank of each task: 0 when it waits for nothing, else 1 + the highest rank it waits for. */
export function ranks(tasks: Pick<TaskInfo, "id" | "dependsOn">[]): Map<number, number> {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const rank = new Map<number, number>();
  const visiting = new Set<number>();
  const visit = (id: number): number => {
    const known = rank.get(id);
    if (known !== undefined) return known;
    // The server refuses loops; if one slipped through, cut it here instead of recursing forever.
    if (visiting.has(id)) return 0;
    visiting.add(id);
    const deps = (byId.get(id)?.dependsOn ?? []).filter((d) => byId.has(d));
    const r = deps.length === 0 ? 0 : 1 + Math.max(...deps.map(visit));
    visiting.delete(id);
    rank.set(id, r);
    return r;
  };
  for (const t of tasks) visit(t.id);
  return rank;
}

/** This many finished tasks stay on the map after nothing waits for them any more. */
const KEEP_DONE = 6;

/** What the All tasks map shows: every open task, the tasks those wait for, and the last few you finished. The list has them all. */
export function mapTasks(tasks: TaskInfo[]): TaskInfo[] {
  const open = tasks.filter((t) => t.state !== "done");
  const needed = new Set(open.flatMap((t) => t.dependsOn));
  const spare = tasks.filter((t) => t.state === "done" && !needed.has(t.id));
  const latest = new Set(
    [...spare]
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.id - a.id)
      .slice(0, KEEP_DONE)
      .map((t) => t.id),
  );
  return tasks.filter((t) => t.state !== "done" || needed.has(t.id) || latest.has(t.id));
}

/**
 * Positions for every task. Tasks with an arrow come first: their first column
 * stacks in id order. Each later task sits at the average height of the tasks it waits for (pushed down if
 * that spot is taken), so edges that skip a column run through empty space
 * instead of behind another box. Tasks without any arrow fill rows below them,
 * as many side by side as shows the boxes largest in `frame`. `under` is the
 * height of what comes below all of them.
 */
export function layout(all: Pick<TaskInfo, "id" | "dependsOn">[], frame: Frame = { width: 720, height: 480 }, under = 0): Placed[] {
  const known = new Set(all.map((t) => t.id));
  const linked = new Set(all.flatMap((t) => t.dependsOn.filter((d) => known.has(d)).flatMap((d) => [d, t.id])));
  const tasks = all.filter((t) => linked.has(t.id));
  const alone = all.filter((t) => !linked.has(t.id)).sort((a, b) => a.id - b.id);
  const rank = ranks(tasks);
  const step = NODE_H + ROW_GAP;
  const columns = new Map<number, Pick<TaskInfo, "id" | "dependsOn">[]>();
  for (const t of [...tasks].sort((a, b) => a.id - b.id)) {
    const r = rank.get(t.id) ?? 0;
    columns.set(r, [...(columns.get(r) ?? []), t]);
  }

  const y = new Map<number, number>();
  const out: Placed[] = [];
  for (const r of [...columns.keys()].sort((a, b) => a - b)) {
    const wanted = (t: Pick<TaskInfo, "id" | "dependsOn">) => {
      const ys = t.dependsOn.map((d) => y.get(d)).filter((v): v is number => v !== undefined);
      return ys.length > 0 ? ys.reduce((a, b) => a + b, 0) / ys.length : 0;
    };
    const col = (columns.get(r) ?? []).map((t) => ({ t, want: r === 0 ? 0 : wanted(t) }));
    if (r > 0) col.sort((a, b) => a.want - b.want || a.t.id - b.t.id);
    let next = 0;
    col.forEach(({ t, want }, row) => {
      const top = r === 0 ? next : Math.max(want, next);
      y.set(t.id, top);
      next = top + step;
      out.push({ id: t.id, rank: r, row, x: r * (NODE_W + COL_GAP), y: top });
    });
  }

  const below = out.length > 0 ? Math.max(...out.map((p) => p.y)) + step : 0;
  const first = columns.get(0)?.length ?? 0;
  const zoom = (n: number) => Math.min(1, frame.width / (n * (NODE_W + COL_GAP) - COL_GAP), frame.height / (below + Math.ceil(alone.length / n) * step - ROW_GAP + under));
  let across = Math.max(1, columns.size);
  for (let n = across + 1; n <= alone.length; n++) if (zoom(n) > zoom(across)) across = n;
  alone.forEach((t, i) => {
    out.push({ id: t.id, rank: 0, row: first + i, x: (i % across) * (NODE_W + COL_GAP), y: below + Math.floor(i / across) * step });
  });
  return out;
}

/**
 * Positions for a plan's tasks (keyed by plan key), laid out like tasks and
 * placed under the table's own boxes. `belowY` is the bottom of those boxes,
 * or null when the table has none.
 */
export function layoutPreview(tasks: { key: string; depends_on: string[] }[], belowY: number | null, frame?: Frame): Map<string, { x: number; y: number }> {
  const idOf = new Map(tasks.map((t, i) => [t.key, i + 1]));
  const placed = layout(tasks.map((t, i) => ({ id: i + 1, dependsOn: t.depends_on.map((d) => idOf.get(d)).filter((d): d is number => d !== undefined) })), frame);
  const top = belowY === null ? 0 : belowY + PLAN_GAP;
  const out = new Map<string, { x: number; y: number }>();
  tasks.forEach((t, i) => {
    const p = placed.find((q) => q.id === i + 1);
    out.set(t.key, { x: p?.x ?? 0, y: top + (p?.y ?? 0) });
  });
  return out;
}

/** Every task that waits on `id`, directly or through others. Picking one of these as a dependency would loop. */
export function dependents(tasks: Pick<TaskInfo, "id" | "dependsOn">[], id: number): Set<number> {
  const out = new Set<number>();
  const stack = [id];
  while (stack.length > 0) {
    const cur = stack.pop() as number;
    for (const t of tasks) {
      if (t.dependsOn.includes(cur) && !out.has(t.id)) {
        out.add(t.id);
        stack.push(t.id);
      }
    }
  }
  return out;
}
