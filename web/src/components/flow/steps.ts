// Where each step of a task's map sits, and which side of its box the arrows use.
// One row when the frame is wide enough to read it; else rows that turn back at
// the edge like a road, so each step stays next to the one before it. A phone gets one column.
import { Position } from "@xyflow/react";

const STEP_W = 200;
const STEP_H = 110;
const GAP_X = 250;
const GAP_Y = 150;
/** Between turning rows there is a label to fit in as well. */
const TURN_Y = 170;
/** Free pixels around the boxes: the caption is in the top ones, the zoom buttons in the bottom ones. */
export const EDGE = { x: 24, top: 36, bottom: 56 };
/** Smaller than this the steps' text is hard to read. */
const READABLE = 0.75;
export const MAX_ZOOM = 1.05;

/** `loop` is where the feedback arrow leaves and arrives, `loopAt` how far along that side (percent). */
export type Sides = { in: Position; out: Position; loop: Position; loopAt?: number };
export type Spot = Sides & { x: number; y: number };
export type StepSpots = { waits: Spot[]; steps: Spot[]; rows: number };

/** Two or more tasks it waits for get a column of their own, so every arrow reaches the first step in the open. */
const ownColumn = (waits: number) => waits > 1;

/** How many boxes fit side by side in a frame this wide and can still be read. */
export function columnsFor(width: number, waits: number, steps: number): number {
  const all = ownColumn(waits) ? steps + 1 : steps + waits;
  let n = all;
  while (n > 2 && (n * GAP_X - (GAP_X - STEP_W)) * READABLE > width - 2 * EDGE.x) n--;
  return n;
}

/** Spots for the tasks it waits for and for its own steps. `run` and `check` say which steps the feedback arrow joins. */
export function placeSteps(waits: number, steps: number, columns: number, vertical: boolean, run: number, check: number): StepSpots {
  const column = ownColumn(waits);
  const chain = column ? steps : steps + waits;
  const wide = vertical ? 1 : Math.max(1, Math.min(chain, column ? columns - 1 : columns));
  const oneRow = !vertical && wide === chain;
  const gapY = vertical || oneRow ? GAP_Y : TURN_Y;
  const left = column ? GAP_X : 0;
  const rowOf = (i: number) => Math.floor(i / wide);
  const spots = Array.from({ length: chain }, (_, i): Spot => {
    const row = rowOf(i);
    const back = row % 2 === 1;
    const along = i % wide;
    return {
      x: left + (back ? wide - 1 - along : along) * GAP_X,
      y: row * gapY,
      in: i === 0 ? (vertical && !column ? Position.Top : Position.Left) : along === 0 ? Position.Top : back ? Position.Right : Position.Left,
      out: i === chain - 1 && !vertical ? (back ? Position.Left : Position.Right) : along === wide - 1 ? Position.Bottom : back ? Position.Left : Position.Right,
      loop: vertical ? Position.Right : Position.Bottom,
    };
  });
  const [from, to] = [spots[check + (column ? 0 : waits)], spots[run + (column ? 0 : waits)]];
  if (!vertical && from && to) {
    if (from.y !== to.y) {
      // One under the other: beside the arrow that goes down.
      from.loop = Position.Top;
      from.loopAt = to.loopAt = 78;
    } else if (from.out === Position.Bottom) from.loopAt = from.x > to.x ? 22 : 78;
  }
  const rows = Math.ceil(chain / wide);
  if (!column) return { waits: spots.slice(0, waits), steps: spots.slice(waits), rows };
  // Beside a single row the column is centred on it.
  const lift = oneRow ? ((waits - 1) * gapY) / 2 : 0;
  return {
    waits: Array.from({ length: waits }, (_, i) => ({ x: 0, y: i * gapY - lift, in: Position.Left, out: Position.Right, loop: Position.Bottom })),
    steps: spots,
    rows,
  };
}

/** How high the frame has to be to show the boxes at the size its width allows. */
export function mapHeight({ waits, steps }: StepSpots, width: number): number {
  const all = [...waits, ...steps];
  const wide = Math.max(...all.map((s) => s.x)) + STEP_W;
  const high = Math.max(...all.map((s) => s.y)) - Math.min(...all.map((s) => s.y)) + STEP_H;
  const zoom = Math.min(MAX_ZOOM, (width - 2 * EDGE.x) / wide);
  return Math.min(640, Math.max(300, Math.ceil(high * zoom) + EDGE.top + EDGE.bottom));
}
