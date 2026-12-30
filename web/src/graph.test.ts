import { describe, expect, it } from "vitest";
import type { TaskInfo } from "../../shared/types.ts";
import { NODE_H, NODE_W, dependents, layout, layoutPreview, mapTasks, ranks } from "./graph.ts";

const t = (id: number, dependsOn: number[] = []) => ({ id, dependsOn });

describe("workflow graph layout", () => {
  it("puts a task one column right of the furthest task it waits for", () => {
    // 1 -> 2 -> 4, and 3 -> 4: 4 sits after the longer chain.
    const r = ranks([t(1), t(2, [1]), t(3), t(4, [2, 3])]);
    expect(Object.fromEntries(r)).toEqual({ 1: 0, 2: 1, 3: 0, 4: 2 });
  });

  it("stacks tasks in the same column by id", () => {
    const placed = layout([t(5), t(2), t(9, [2])]);
    const byId = Object.fromEntries(placed.map((p) => [p.id, p]));
    expect(byId[2]).toMatchObject({ rank: 0, row: 0 });
    expect(byId[5]).toMatchObject({ rank: 0, row: 1 });
    expect(byId[9]).toMatchObject({ rank: 1, row: 0 });
    expect(byId[9]?.x).toBeGreaterThan(byId[2]?.x ?? 0);
    expect(byId[5]?.y).toBeGreaterThan(byId[2]?.y ?? 0);
  });

  it("keeps a column-skipping edge clear of the box in between", () => {
    // 1 and 2 start; 3 waits for 2; 4 waits for 1 and 3. 3 lines up with 2,
    // so the 1 -> 4 edge doesn't pass behind it.
    const byId = Object.fromEntries(layout([t(1), t(2), t(3, [2]), t(4, [1, 3])]).map((p) => [p.id, p]));
    expect(byId[3]?.y).toBe(byId[2]?.y);
    expect(byId[4]?.y).toBeGreaterThan(byId[1]?.y ?? 0);
    expect(byId[4]?.y).toBeLessThan(byId[3]?.y ?? 0);
  });

  it("ignores dependencies on tasks it wasn't given, and survives a loop", () => {
    expect(ranks([t(1, [99])]).get(1)).toBe(0);
    const r = ranks([t(1, [2]), t(2, [1])]);
    expect(r.size).toBe(2);
  });

  it("finds everything downstream of a task", () => {
    const tasks = [t(1), t(2, [1]), t(3, [2]), t(4)];
    expect([...dependents(tasks, 1)].sort()).toEqual([2, 3]);
    expect(dependents(tasks, 4).size).toBe(0);
  });

  it("lays a plan's tasks out by key, below the table's own boxes", () => {
    const spots = layoutPreview([{ key: "t1", depends_on: [] }, { key: "t2", depends_on: ["t1"] }, { key: "t3", depends_on: [] }], 300);
    expect(spots.get("t1")?.y).toBeGreaterThan(300);
    expect(spots.get("t2")?.x).toBeGreaterThan(spots.get("t1")?.x ?? 0);
    expect((spots.get("t3")?.y ?? 0) - (spots.get("t1")?.y ?? 0)).toBeGreaterThanOrEqual(NODE_H);
    expect(layoutPreview([{ key: "a", depends_on: [] }], null).get("a")).toEqual({ x: 0, y: 0 });
  });

  it("puts tasks without arrows in rows, under the ones with arrows", () => {
    const alone = layout(Array.from({ length: 40 }, (_, i) => t(i + 1)));
    const wide = Math.max(...alone.map((p) => p.x)) + NODE_W;
    const high = Math.max(...alone.map((p) => p.y)) + NODE_H;
    expect(high).toBeLessThan(wide);
    expect(new Set(alone.map((p) => `${p.x},${p.y}`)).size).toBe(40);

    const mixed = layout([t(1), t(2, [1]), t(3), t(4)], { width: 640, height: 480 });
    const y = (id: number) => mixed.find((p) => p.id === id)!.y;
    expect(y(2)).toBe(y(1));
    expect(Math.min(y(3), y(4))).toBeGreaterThanOrEqual(y(1) + NODE_H);
  });
});

describe("tasks without arrows, in the frame there is", () => {
  const tasks = Array.from({ length: 7 }, (_, i) => t(i + 1));
  const columns = (width: number, height: number, under = 0) => new Set(layout(tasks, { width, height }, under).map((p) => p.x)).size;

  it("puts no more side by side than it takes to show them at full size", () => {
    expect(columns(1180, 765)).toBe(2);
    expect(columns(1180, 440)).toBe(3);
  });

  it("puts more side by side when a plan comes under them, and fewer in a narrow frame", () => {
    expect(columns(1180, 510)).toBe(3);
    expect(columns(1180, 510, 340)).toBe(4);
    expect(columns(420, 480)).toBe(2);
  });
});

describe("the tasks on the All tasks map", () => {
  const task = (id: number, state: TaskInfo["state"], dependsOn: number[] = []) => ({ id, state, dependsOn, updatedAt: `2026-01-${String(id).padStart(2, "0")}` }) as unknown as TaskInfo;

  it("leaves out older finished tasks that no open task waits for", () => {
    const done = Array.from({ length: 12 }, (_, i) => task(i + 1, "done"));
    const shown = mapTasks([...done, task(20, "todo", [1]), task(21, "working")]).map((x) => x.id);
    expect(shown).toEqual([1, 7, 8, 9, 10, 11, 12, 20, 21]);
  });

  it("shows every task of a table with only a few finished ones", () => {
    const all = [task(1, "done"), task(2, "done"), task(3, "failed")];
    expect(mapTasks(all)).toEqual(all);
  });
});
