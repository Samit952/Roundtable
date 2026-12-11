import { describe, expect, it } from "vitest";
import { NODE_H, dependents, layout, layoutPreview, ranks } from "./graph.ts";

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
});
