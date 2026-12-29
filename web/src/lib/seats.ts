// What the page says about an AI that can't be used, from the one answer in shared/usable.ts.
import { CHAIR_SEATS, type ChairSeat, type CheckStatus } from "../../../shared/types.ts";

/**
 * The Chair the setup starts with: the current one, unless it is off or its program is
 * missing or not signed in and the other one works. `chosen`: you picked it here, so only
 * one that can't be the Chair at all is replaced.
 */
export function startingChair(chair: ChairSeat, chosen: boolean, status: (id: ChairSeat) => CheckStatus | undefined, on: (id: ChairSeat) => boolean): ChairSeat {
  const possible = (id: ChairSeat) => on(id) && status(id) !== "missing";
  const works = (id: ChairSeat) => possible(id) && status(id) !== "signed-out";
  if (works(chair) || (chosen && possible(chair))) return chair;
  return CHAIR_SEATS.find(works) ?? (possible(chair) ? chair : (CHAIR_SEATS.find(possible) ?? chair));
}
