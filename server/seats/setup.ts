// Which AIs are on this computer and signed in, kept for everything that asks whether
// one can be used (shared/usable.ts). It comes from the same look as the setup list:
// Roundtable starts the official programs and never reads a login (A14 rule 2).
import { SEAT_IDS, isSeatId, type CheckItem, type SeatId, type SeatSetup } from "../../shared/types.js";

/** How old a look may be before asking makes a new one in the background (ms). One that found a problem is looked at again sooner. */
const FINE_MS = 15 * 60_000;
const PROBLEM_MS = 2 * 60_000;

export class SetupWatch {
  private readonly known = new Map<SeatId, SeatSetup & { at: number }>();
  private readonly looking = new Map<SeatId, Promise<void>>();
  private readonly listeners = new Set<() => void>();

  /** `look` is one seat's row of the setup list. */
  constructor(private readonly lookAt: (seat: SeatId) => Promise<CheckItem>) {}

  /** What is known now ("unknown" before the first look). An old answer is looked up again in the background. */
  read(now = Date.now()): Record<SeatId, SeatSetup> {
    const old = SEAT_IDS.filter((s) => {
      const k = this.known.get(s);
      return k !== undefined && now - k.at > (k.status === "missing" || k.status === "signed-out" ? PROBLEM_MS : FINE_MS);
    });
    if (old.length > 0) void this.look(old);
    return Object.fromEntries(
      SEAT_IDS.map((s) => {
        const { status = "unknown", fix, fixIsCommand } = this.known.get(s) ?? {};
        return [s, { status, ...(fix ? { fix } : {}), ...(fixIsCommand ? { fixIsCommand } : {}) }];
      }),
    ) as Record<SeatId, SeatSetup>;
  }

  /** Looks at these seats now. Never throws; a look that is going is waited for, not doubled. */
  async look(seats: readonly SeatId[] = SEAT_IDS): Promise<void> {
    await Promise.all(
      seats.map((s) => {
        const going =
          this.looking.get(s) ??
          this.lookAt(s)
            .then((item) => this.note([item]))
            .catch((err: unknown) => console.warn(`Couldn't look at ${s}:`, err instanceof Error ? err.message : err))
            .finally(() => this.looking.delete(s));
        this.looking.set(s, going);
        return going;
      }),
    );
  }

  /** Takes over rows someone else just looked up (the setup list). */
  note(items: readonly CheckItem[]): void {
    let changed = false;
    for (const i of items) {
      if (!isSeatId(i.id)) continue;
      changed ||= (this.known.get(i.id)?.status ?? "unknown") !== i.status;
      this.known.set(i.id, { status: i.status, at: Date.now(), ...(i.fix ? { fix: i.fix } : {}), ...(i.fixIsCommand ? { fixIsCommand: true } : {}) });
    }
    if (changed) for (const fn of this.listeners) fn();
  }

  /** Hears when an AI was installed, signed in or out. */
  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
}
