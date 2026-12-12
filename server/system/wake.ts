// Notices that the computer slept (A13): a timer ticks every few seconds, and a
// gap much longer than that between two ticks means the computer was asleep.
export type WakeDetectorOptions = {
  /** How often to tick (ms). */
  intervalMs?: number;
  /** A gap longer than this between ticks counts as sleep (ms). */
  gapMs?: number;
  now?: () => number;
};

export class WakeDetector {
  private readonly intervalMs: number;
  private readonly gapMs: number;
  private readonly now: () => number;
  private last: number;
  private timer: NodeJS.Timeout | null = null;
  private readonly listeners: ((wokeAt: number, sleptMs: number) => void)[] = [];

  constructor(opts: WakeDetectorOptions = {}) {
    this.intervalMs = opts.intervalMs ?? 5_000;
    this.gapMs = opts.gapMs ?? 30_000;
    this.now = opts.now ?? Date.now;
    this.last = this.now();
  }

  onWake(fn: (wokeAt: number, sleptMs: number) => void): void {
    this.listeners.push(fn);
  }

  start(): void {
    if (this.timer) return;
    this.last = this.now();
    this.timer = setInterval(() => this.check(), this.intervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** One tick. Returns true when it noticed a wake. Public for tests. */
  check(at = this.now()): boolean {
    const gap = at - this.last;
    this.last = at;
    if (gap <= this.gapMs) return false;
    for (const fn of this.listeners) {
      try {
        fn(at, gap);
      } catch (err) {
        console.error("A wake listener failed:", err instanceof Error ? err.message : err);
      }
    }
    return true;
  }
}
