import { describe, expect, it } from "vitest";
import type { PlanInfo } from "../../../shared/types.ts";
import { reasonFor } from "./PlanReview.tsx";

describe("Why this seat, when you pick another one", () => {
  const plan = { kind: "goal", draft: { summary: "", tasks: [{ key: "t1", title: "T", details: "", seat: "codex", why_this_seat: "Codex is best at small fixes", acceptance: [], depends_on: [] }] } } as unknown as PlanInfo;

  it("drops the Chair's reason, and has it again with the Chair's pick", () => {
    expect(reasonFor(plan, { key: "t1", why: "Codex is best at small fixes" }, "claude")).toBe("");
    expect(reasonFor(plan, { key: "t1", why: "" }, "codex")).toBe("Codex is best at small fixes");
  });

  it("keeps what you wrote", () => {
    expect(reasonFor(plan, { key: "t1", why: "It knows this page" }, "claude")).toBe("It knows this page");
  });
});
