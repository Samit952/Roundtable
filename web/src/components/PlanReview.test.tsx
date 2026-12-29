import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import type { PlanInfo, TableInfo, TaskInfo } from "../../../shared/types.ts";
import { setDraft } from "../lib/drafts.ts";
import { PlanEditor, type EditTask } from "./PlanReview.tsx";

const table = { id: 1, seats: [{ seat: "claude", role: "", enabled: true }] } as unknown as TableInfo;
const base = { title: "Dark mode", details: "All pages", seat: "claude", why_this_seat: "", acceptance: [] };
const goal = (status: PlanInfo["status"]) => ({ id: 1, tableId: 1, kind: "goal", goal: "dark mode", status, error: null, draft: { summary: "", tasks: [{ ...base, key: "t1", depends_on: [] }] } }) as unknown as PlanInfo;
const fill = (status: PlanInfo["status"], was?: string) => ({ ...goal(status), kind: "fill", draft: { summary: "", tasks: [{ ...base, id: 4, ...(was ? { was } : {}) }] } }) as unknown as PlanInfo;
const page = (plan: PlanInfo, tasks: TaskInfo[] = []) =>
  renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <PlanEditor table={table} plan={plan} tasks={tasks} onDone={() => undefined} />
    </QueryClientProvider>,
  );

afterEach(() => setDraft("plan:1", undefined));

describe("a plan you were editing when it was approved elsewhere", () => {
  it("shows the approved words and says that yours aren't in it", () => {
    const mine = [{ key: "t1", taskId: null, title: "Dark mode", details: "Only the home page", seat: "claude", why: "", acceptance: "", dependsOn: [], kind: "", difficulty: "", model: "", effort: "", route: null }] as EditTask[];
    setDraft("plan:1", mine);
    expect(page(goal("ready"))).toContain("Only the home page");
    const after = page(goal("approved"));
    expect(after).toContain("All pages");
    expect(after).not.toContain("Only the home page");
    expect(after).toContain("Approved in another window, without the changes you made here.");
    setDraft("plan:1", undefined);
    expect(page(goal("approved"))).toContain("Approved. The tasks are on the table.");
  });
});

describe("a one-line task the Chair filled in", () => {
  const now = [{ id: 4, title: "Dark mode", details: "All pages" }] as unknown as TaskInfo[];
  it("shows what you wrote, never the Chair's words", () => {
    expect(page(fill("approved", "make it dark"), now)).toContain("You wrote: make it dark");
    // A plan from before your line was kept: once it's approved, the task holds the Chair's words.
    expect(page(fill("approved"), now)).not.toContain("You wrote");
    expect(page(fill("ready"), [{ id: 4, title: "make it dark", details: "" }] as unknown as TaskInfo[])).toContain("You wrote: make it dark");
  });
});
