import { describe, expect, it } from "vitest";
import { WakeDetector } from "./wake.js";

describe("WakeDetector", () => {
  it("calls its listeners when the gap between ticks is longer than the limit", () => {
    let t = 1_000;
    const wake = new WakeDetector({ now: () => t, gapMs: 30_000 });
    const seen: [number, number][] = [];
    wake.onWake((at, slept) => seen.push([at, slept]));
    t += 5_000;
    expect(wake.check()).toBe(false);
    t += 29_000;
    expect(wake.check()).toBe(false);
    t += 10 * 60_000;
    expect(wake.check()).toBe(true);
    expect(seen).toEqual([[t, 10 * 60_000]]);
    t += 5_000;
    expect(wake.check()).toBe(false);
  });

  it("keeps going when a listener throws", () => {
    let t = 0;
    const wake = new WakeDetector({ now: () => t });
    let called = false;
    wake.onWake(() => {
      throw new Error("boom");
    });
    wake.onWake(() => {
      called = true;
    });
    t = 60_000;
    expect(wake.check()).toBe(true);
    expect(called).toBe(true);
  });
});
