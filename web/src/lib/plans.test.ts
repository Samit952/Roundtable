import { describe, expect, it } from "vitest";
import type { Plan, PlanInfo } from "../../../shared/types.ts";
import { graphPreview, openPlans, openPlansText, previewPlanId } from "./plans.ts";

const draft = (title: string): Plan => ({
  summary: "",
  tasks: [
    { key: "t1", title, details: "", seat: "claude", why_this_seat: "", acceptance: [], depends_on: [] },
    { key: "t2", title: `${title} again`, details: "", seat: "claude", why_this_seat: "", acceptance: [], depends_on: ["t1"] },
  ],
});
const plan = (id: number, status: PlanInfo["status"], goal: string) => ({ id, status, goal, kind: "goal", draft: status === "ready" ? draft(goal) : null }) as unknown as PlanInfo;

describe("the plans on the overview", () => {
  it("shows every one that is being made or waits for you, a new one last", () => {
    const old = plan(1, "ready", "delete the old blog");
    const all = [plan(3, "approved", "x"), plan(2, "planning", "add a gallery"), old, plan(4, "failed", "y")];
    expect(openPlans(all).map((p) => p.goal)).toEqual(["delete the old blog", "add a gallery"]);
    // Once it is ready, the new one is still where it was.
    expect(openPlans([old, plan(2, "ready", "add a gallery")]).map((p) => p.goal)).toEqual(["delete the old blog", "add a gallery"]);
  });

  it("says how many there are", () => {
    const one = plan(1, "ready", "a");
    expect(openPlansText([one])).toBeNull();
    expect(openPlansText([one, plan(2, "planning", "b")])).toBe("1 plan waits for you, 1 is still being made. The newest is last.");
    expect(openPlansText([plan(1, "planning", "a"), plan(2, "planning", "b")])).toBe("2 plans are being made. The newest is last.");
    expect(openPlansText([one, plan(2, "ready", "b")])).toBe("2 plans wait for you. The newest is last.");
  });

  it("draws the tasks of all of them, each box leading to its own plan", () => {
    const both = graphPreview([{ id: 1, draft: draft("a") }, { id: 12, draft: draft("b") }]);
    expect(new Set(both?.tasks.map((t) => t.key)).size).toBe(4);
    expect(both?.tasks[3]).toMatchObject({ title: "b again", depends_on: [both?.tasks[2]?.key] });
    expect(both?.tasks.map((t) => previewPlanId(t.key))).toEqual([1, 1, 12, 12]);
    expect(graphPreview([])).toBeNull();
  });
});
