import { describe, expect, it } from "vitest";
import type { CheckLoop } from "../chair/check.js";
import { openDb } from "../db/index.js";
import type { Starter } from "../runs/starter.js";
import { runsApi } from "./runs.js";

describe("the look at GitHub when you come back to the page", () => {
  it("answers at once, however long GitHub takes", async () => {
    const db = openDb(":memory:");
    let looks = 0;
    const slow = { tick: () => (looks++, new Promise<number>(() => undefined)) } as unknown as CheckLoop;
    const answer = Promise.resolve(runsApi(db, {} as Starter, slow).request("/prs/refresh", { method: "POST" }));
    const late = new Promise<string>((resolve) => setTimeout(() => resolve("still waiting"), 500));
    expect(await Promise.race([answer.then((r) => r.status), late])).toBe(202);
    expect(looks).toBe(1);
    db.close();
  });
});
