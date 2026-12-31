import { describe, expect, it } from "vitest";
import { TOUR } from "./Tour.tsx";

describe("the tour", () => {
  it("explains the usage bars the way they are drawn: full means used up", () => {
    expect(TOUR.find((s) => s.target === "seats")?.body).toContain("how much of each plan's usage is used up");
  });
});
