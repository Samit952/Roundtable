// Models a seat's CLI refused ("not recognized as a known model"): a plan that
// doesn't include them, like Gemini 4 Carbon and Neon on a free Antigravity plan.
// The router stops picking them until Roundtable restarts. Kept in memory only:
// an upgrade to the plan is picked up on the next start.
import type { SeatId } from "../../shared/types.js";

const refused: Partial<Record<SeatId, Set<string>>> = {};

/** Remembers that this seat's CLI refused this model. */
export function noteRefusedModel(seat: SeatId, model: string): void {
  (refused[seat] ??= new Set()).add(model);
}

/** The refused models per seat, as the router reads them. */
export function refusedModels(): Partial<Record<SeatId, ReadonlySet<string>>> {
  return refused;
}

/** Forgets every refusal (tests). */
export function clearRefusedModels(): void {
  for (const seat of Object.keys(refused) as SeatId[]) delete refused[seat];
}
