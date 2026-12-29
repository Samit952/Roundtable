// What the router needs to know, read from the database and the usage meters.
import type { Database } from "better-sqlite3";
import { SEAT_MODELS } from "../../shared/models.js";
import { SEAT_IDS, isSeatId, type SeatId, type SeatUsage, type TableInfo } from "../../shared/types.js";
import { outcomeCounts } from "../db/outcomes.js";
import { highestUse } from "../usage/readings.js";
import { refusedModels } from "./refused.js";
import type { RouteContext } from "./router.js";

/** Each seat's meter, 0 to 100: the higher of its 5-hour and weekly windows. Missing = not reported. */
export function usagePercents(seats: Partial<Record<SeatId, SeatUsage | null>> | null | undefined): Partial<Record<SeatId, number>> {
  const out: Partial<Record<SeatId, number>> = {};
  for (const [seat, u] of Object.entries(seats ?? {})) {
    if (!isSeatId(seat)) continue;
    const pct = highestUse(u ?? null);
    if (pct !== null) out[seat] = pct;
  }
  return out;
}

/** Tasks running or queued per seat, across every table: one AI account serves them all. */
export function seatLoad(db: Database, exceptTaskId?: number): Partial<Record<SeatId, number>> {
  const rows = db
    .prepare("SELECT seat, COUNT(*) AS n FROM tasks WHERE seat IS NOT NULL AND id <> ? AND (state = 'working' OR (state = 'todo' AND queued = 1)) GROUP BY seat")
    .all(exceptTaskId ?? -1) as { seat: string; n: number }[];
  const out: Partial<Record<SeatId, number>> = {};
  for (const r of rows) if (isSeatId(r.seat)) out[r.seat] = r.n;
  return out;
}

/**
 * The catalog models each seat's account can use, where Roundtable knows: the ones
 * its CLI lists (agy usage), minus any the CLI refused. A seat it knows nothing
 * about is left out, and so every model stays in for it.
 */
export function usableModels(
  usage: Partial<Record<SeatId, SeatUsage | null>> | null | undefined,
  refused: Partial<Record<SeatId, ReadonlySet<string>>> = {},
): Partial<Record<SeatId, string[]>> {
  const out: Partial<Record<SeatId, string[]>> = {};
  for (const seat of SEAT_IDS) {
    const listed = usage?.[seat]?.models;
    const no = refused[seat];
    if (!listed?.length && !no?.size) continue;
    const base = listed?.length ? listed : SEAT_MODELS[seat].models.map((m) => m.id);
    const left = base.filter((id) => !no?.has(id));
    if (left.length > 0) out[seat] = left;
  }
  return out;
}

export function routeContext(
  db: Database,
  table: TableInfo,
  opts: { seats: readonly SeatId[]; usage?: Partial<Record<SeatId, SeatUsage | null>> | null; exceptTaskId?: number; refused?: Partial<Record<SeatId, ReadonlySet<string>>> },
): RouteContext {
  const refused = opts.refused ?? refusedModels();
  return {
    seats: opts.seats,
    settings: table.seats,
    mode: table.routingMode,
    usagePct: usagePercents(opts.usage),
    load: seatLoad(db, opts.exceptTaskId),
    outcomes: outcomeCounts(db),
    models: usableModels(opts.usage, refused),
    refused,
  };
}
