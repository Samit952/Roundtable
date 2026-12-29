import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { TableInfo, TaskInfo } from "../../../shared/types.ts";
import { ActionCard } from "./ActionCard.tsx";

const table = { id: 1, checker: "chair", maxRounds: 3, chairSeat: "claude", baseBranch: "main", seats: [] } as unknown as TableInfo;
const task = { id: 4, tableId: 1, title: "T", seat: "claude", state: "needs_you", round: 1, runId: 1, checker: null, prUrl: null, pushHold: null, dependsOn: [] } as unknown as TaskInfo;
const card = (t: TaskInfo) =>
  renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <ActionCard table={table} task={t} tasks={[t]} />
    </QueryClientProvider>,
  );

describe("the card of a task in Needs you", () => {
  it("offers Approve", () => {
    expect(card(task)).toContain("Approve and open the PR");
  });

  it("after a stopped push, lists what was found and offers to push it anyway", () => {
    const html = card({ ...task, pushHold: { key: "k", items: [{ kind: "secret", file: "src/client.ts", line: 4, what: "what looks like a GitHub token" }] } });
    expect(html).toContain("Not pushed");
    expect(html).toMatch(/src\/client\.ts<\/code>, line 4: what looks like a GitHub token/);
    expect(html).toContain("Push it anyway");
    expect(html).not.toContain("Approve and open the PR");
  });
});
