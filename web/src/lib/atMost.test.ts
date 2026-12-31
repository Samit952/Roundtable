import { describe, expect, it } from "vitest";
import { atMost } from "./atMost.ts";

describe("calls that can take minutes", () => {
  it("run two at a time, in order, and a failed one makes room too", async () => {
    const slow = atMost(2);
    const started: number[] = [];
    const ends: { ok: () => void; fail: () => void }[] = [];
    const all = [0, 1, 2, 3].map((i) =>
      slow(() => {
        started.push(i);
        return new Promise<number>((resolve, reject) => (ends[i] = { ok: () => resolve(i), fail: () => reject(new Error("no")) }));
      }),
    );
    const settle = () => new Promise((r) => setTimeout(r, 0));
    await settle();
    expect(started).toEqual([0, 1]);
    const failed = expect(all[0]).rejects.toThrow("no");
    ends[0]?.fail();
    await failed;
    await settle();
    expect(started).toEqual([0, 1, 2]);
    ends[1]?.ok();
    ends[2]?.ok();
    await settle();
    ends[3]?.ok();
    expect(await Promise.all(all.slice(1))).toEqual([1, 2, 3]);
  });
});
