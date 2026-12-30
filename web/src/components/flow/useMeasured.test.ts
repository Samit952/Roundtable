import { describe, expect, it } from "vitest";
import type { Node, NodeChange } from "@xyflow/react";
import { measuredNodes, withSizes, type Sizes } from "./useMeasured.ts";

const box = (id: string): Node => ({ id, position: { x: 0, y: 0 }, data: {} });
const size = (id: string, width: number, height: number): NodeChange => ({ type: "dimensions", id, dimensions: { width, height } });

describe("the measured size of a map's boxes", () => {
  it("stays with a box when its data is new", () => {
    const sizes = withSizes(new Map(), [size("a", 200, 90), size("b", 200, 110)]);
    expect(measuredNodes([box("a"), box("c")], sizes).map((n) => n.measured)).toEqual([{ width: 200, height: 90 }, undefined]);
  });

  it("changes only when a box did", () => {
    const sizes: Sizes = withSizes(new Map(), [size("a", 200, 90)]);
    expect(withSizes(sizes, [size("a", 200, 90), { type: "select", id: "a", selected: true }])).toBe(sizes);
    expect(withSizes(sizes, [size("a", 200, 120)]).get("a")).toEqual({ width: 200, height: 120 });
  });
});
