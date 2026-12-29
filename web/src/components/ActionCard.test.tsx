import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { TableInfo, TaskInfo } from "../../../shared/types.ts";
import { ActionCard } from "./ActionCard.tsx";

const table = { id: 1, checker: "chair", maxRounds: 3, chairSeat: "claude", baseBranch: "main", seats: [] } as unknown as TableInfo;
const task = { id: 4, tableId: 1, title: "T", seat: "claude", state: "needs_you", round: 1, runId: 1, checker: null, prUrl: null, pushHold: null, dependsOn: [] } as unknown as TaskInfo;
const card = (t: TaskInfo, at: TableInfo = table) =>
  renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <ActionCard table={at} task={t} tasks={[t]} />
    </QueryClientProvider>,
  );

describe("the card of a task in Needs you", () => {
  it("offers Approve", () => {
    expect(card(task)).toContain("Approve and open the PR");
  });

  it("promises no pull request in a project that isn't on GitHub", () => {
    const html = card(task, { ...table, githubRepo: null });
    expect(html).toContain("Approve</button>");
    expect(html).not.toContain("PR");
  });

  it("after a stopped push, lists what was found and offers to push it anyway", () => {
    const html = card({ ...task, pushHold: { key: "k", items: [{ kind: "secret", file: "src/client.ts", line: 4, what: "what looks like a GitHub token" }] } });
    expect(html).toContain("Not pushed");
    expect(html).toMatch(/src\/client\.ts<\/code>, line 4: what looks like a GitHub token/);
    expect(html).toContain("Push it anyway");
    expect(html).not.toContain("Approve and open the PR");
    const conflict = card({ ...task, pushHold: { key: "k", items: [{ kind: "conflict", file: "a.ts", line: 2, what: "a merge conflict that isn't resolved" }] } });
    expect(conflict).toContain("some files still hold a merge conflict");
  });
});

describe("the card of a task in Review without a pull request", () => {
  it("names the branch to merge", () => {
    const html = card({ ...task, state: "review", branch: "rt/4-footer", result: "local" }, { ...table, githubRepo: null, path: "C:/work/site" });
    expect(html).toContain("Merge it into main, then mark the task done");
    expect(html).toContain("git merge rt/4-footer");
    expect(html).toContain("It&#x27;s merged, mark it done");
  });
});

describe("the card of a one-line task", () => {
  const seats = (["claude", "codex"] as const).map((seat) => ({ seat, role: "", enabled: true, model: "auto", effort: "auto" }));
  const usage = (claude: string) => ({ seats: {}, out: {}, stopAt: 90, setup: { claude: { status: claude }, agy: { status: "ok" }, codex: { status: "ok" } } });
  const oneLine = (claude: string) => {
    const client = new QueryClient();
    client.setQueryData(["usage"], usage(claude));
    const t = { ...task, state: "todo", seat: null, chairFills: true, queued: false } as TaskInfo;
    return renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <ActionCard table={{ ...table, seats }} task={t} tasks={[t]} />
      </QueryClientProvider>,
    );
  };

  it("offers to start with an AI that is installed", () => {
    expect(oneLine("ok")).toContain("Start with Claude Code");
    const html = oneLine("missing");
    expect(html).toContain("Start with Codex CLI");
    expect(html).not.toContain("Claude Code");
  });
});
