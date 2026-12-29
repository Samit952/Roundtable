import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { refetcher } from "./refetch.ts";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("refetching while changes keep coming", () => {
  it("shows what came in although each answer takes longer than the next change", async () => {
    const qc = new QueryClient();
    let lines = 0;
    let asked = 0;
    let shown = -1;
    const stop = new QueryObserver(qc, {
      queryKey: ["log", 1],
      queryFn: async () => {
        asked++;
        const now = lines;
        await sleep(30);
        return now;
      },
    }).subscribe((r) => (shown = r.data ?? shown));
    await sleep(50);
    expect(shown).toBe(0);

    const again = refetcher(qc);
    for (let i = 0; i < 30; i++) {
      lines++;
      again(["log", 1]);
      await sleep(10);
    }
    expect(shown).toBeGreaterThan(5); // not only after the last line
    expect(asked).toBeLessThan(20);
    await sleep(100);
    expect(shown).toBe(30); // and nothing is missed at the end
    stop();
    qc.clear();
  });

  it("refetches the idle ones under a key at once, and survives one nobody shows any more", async () => {
    const qc = new QueryClient();
    const asked = { a: 0, b: 0 };
    const watch = (k: "a" | "b", ms: number) => new QueryObserver(qc, { queryKey: ["runs", k], queryFn: async () => (await sleep(ms), ++asked[k]) }).subscribe(() => undefined);
    const stopA = watch("a", 1);
    const stopB = watch("b", 40);
    await sleep(15);
    stopB(); // closed before its first answer
    refetcher(qc)(["runs"]);
    await sleep(15);
    expect(asked.a).toBe(2);
    await sleep(80);
    expect(asked).toEqual({ a: 2, b: 1 });
    stopA();
    qc.clear();
  });
});
