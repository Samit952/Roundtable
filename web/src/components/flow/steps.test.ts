import { Position } from "@xyflow/react";
import { describe, expect, it } from "vitest";
import { columnsFor, mapHeight, placeSteps, type Spot } from "./steps.ts";

const W = 200;
const H = 110;
/** The zoom that shows a map this wide in a frame, and so the size of its 12 px text. */
const textSize = (spots: Spot[], width: number) => 12 * Math.min(1.05, (width - 48) / (Math.max(...spots.map((s) => s.x)) + W));

describe("a task's map", () => {
  it("stays readable in the middle column of any window", () => {
    // The column is 390 px wide in a 1024 px window, 586 in 1280, 672 in 1366, 746 in 1440, 842 in 1536 and 1226 in 1920.
    for (const width of [390, 586, 672, 746, 842, 1226]) {
      for (const steps of [5, 6]) {
        for (const waits of [0, 1, 2, 4]) {
          const spots = placeSteps(waits, steps, columnsFor(width, waits, steps), false, 1, 2);
          expect(textSize([...spots.waits, ...spots.steps], width), `${width} px, ${waits} waits, ${steps} steps`).toBeGreaterThanOrEqual(9);
        }
      }
    }
  });

  it("is one row where that can be read, and rows that turn back where it can't", () => {
    expect(placeSteps(0, 6, columnsFor(1226, 0, 6), false, 1, 2).rows).toBe(1);
    const { rows, steps } = placeSteps(0, 6, 3, false, 1, 2);
    expect(rows).toBe(2);
    expect(steps.map((s) => s.x)).toEqual([0, 250, 500, 500, 250, 0]);
    // Every step sits next to the one before it.
    steps.slice(1).forEach((s, i) => expect(Math.abs(s.x - steps[i]!.x) + Math.abs(s.y - steps[i]!.y)).toBeLessThanOrEqual(250));
    expect(steps[2]).toMatchObject({ out: Position.Bottom });
    expect(steps[3]).toMatchObject({ in: Position.Top, out: Position.Left });
  });

  it("never draws two boxes over each other", () => {
    for (const vertical of [false, true])
      for (const columns of [2, 3, 4, 5, 6, 7])
        for (const waits of [0, 1, 2, 3, 6]) {
          const spots = placeSteps(waits, 6, columns, vertical, 1, 2);
          const all = [...spots.waits, ...spots.steps];
          all.forEach((a, i) => all.slice(i + 1).forEach((b) => expect(Math.abs(a.x - b.x) >= W || Math.abs(a.y - b.y) >= H).toBe(true)));
        }
  });

  it("stacks what it waits for in one column, with an open way to the first step", () => {
    for (const vertical of [false, true])
      for (const columns of [2, 3, 7]) {
        const { waits, steps } = placeSteps(3, 5, columns, vertical, 1, 2);
        expect(waits.map((s) => s.x)).toEqual([0, 0, 0]);
        expect(waits.every((s) => s.out === Position.Right)).toBe(true);
        expect(steps[0]).toMatchObject({ x: 250, in: Position.Left });
        expect(Math.min(...steps.map((s) => s.x))).toBe(250); // nothing between the two columns
      }
  });

  it("gives the feedback arrow a way of its own", () => {
    // One row: under both boxes.
    expect(placeSteps(0, 6, 6, false, 1, 2).steps[2]).toMatchObject({ loop: Position.Bottom });
    // The check is the last of its row: the arrow down has the middle.
    expect(placeSteps(0, 6, 3, false, 1, 2).steps[2]).toMatchObject({ out: Position.Bottom, loop: Position.Bottom, loopAt: 22 });
    // The check is under the run: beside the arrow between them.
    const { steps } = placeSteps(0, 6, 2, false, 1, 2);
    expect(steps[1]).toMatchObject({ loop: Position.Bottom, loopAt: 78 });
    expect(steps[2]).toMatchObject({ loop: Position.Top, loopAt: 78 });
  });

  it("asks for the height its rows need, up to a limit", () => {
    expect(mapHeight(placeSteps(0, 6, 6, false, 1, 2), 1226)).toBe(300);
    const three = mapHeight(placeSteps(0, 6, 2, false, 1, 2), 390);
    expect(three).toBeGreaterThan(400);
    expect(mapHeight(placeSteps(20, 6, 3, false, 1, 2), 746)).toBe(640);
  });
});
