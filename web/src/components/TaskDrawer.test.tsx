import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { TableInfo, TaskChanges, TaskInfo } from "../../../shared/types.ts";
import { ChangeList, Changes, DeleteQuestion, Overview } from "./TaskDrawer.tsx";

const files = [{ status: "M", path: "README.md" }, { status: "A", path: "two.txt" }];
const text = (c: Partial<TaskChanges>, running = false) =>
  renderToStaticMarkup(<ChangeList changes={{ files, more: 0, compared: true, branch: "rt/1-footer", ...c }} baseBranch="main" running={running} />).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("the Changes tab", () => {
  it("says what the files are compared with", () => {
    expect(text({})).toContain("2 files on rt/1-footer , against main");
    expect(text({ compared: false })).toContain("2 files on rt/1-footer , over all its runs");
    expect(text({ more: 3 })).toMatch(/5 files .* and 3 more/);
  });

  it("says that a running round counts later", () => {
    expect(text({}, true)).toContain("What the run is changing now is counted when it ends.");
    expect(text({ files: [] })).toContain("No files changed.");
  });
});

describe("the pull request in the Changes tab", () => {
  const changes = (t: Partial<TaskInfo>, table: Partial<TableInfo> = { issuesSync: true }) =>
    renderToStaticMarkup(
      <QueryClientProvider client={new QueryClient()}>
        <Changes table={table as TableInfo} task={{ id: 4, runId: null, prUrl: "https://github.com/me/x/pull/5", issueUrl: "https://github.com/me/x/issues/3", prState: null, ...t } as TaskInfo} />
      </QueryClientProvider>,
    ).replace(/<!-- -->|<[^>]+>/g, "");

  it("is called open only while it is", () => {
    expect(changes({ state: "review" })).toContain("Pull request #5 is open on GitHub.");
    expect(changes({ state: "done", prState: "merged" })).toContain("Pull request #5 is merged.");
    const old = changes({ state: "done" });
    expect(old).toContain("Pull request #5 is on GitHub.");
    expect(old).toContain("Issue #3 is on GitHub.");
  });

  it("promises to close the issue only while the sync does that", () => {
    expect(changes({ state: "review" })).toContain("Issue #3 on GitHub closes when this task is done.");
    expect(changes({ state: "review" }, { issuesSync: false })).toContain("Issue #3 is on GitHub. Issues sync is off, so it stays open until you close it there.");
  });
});

describe("the question before a task is deleted", () => {
  const ask = (t: Partial<TaskInfo>, neededBy = 0) => {
    const html = renderToStaticMarkup(<DeleteQuestion task={{ state: "review", prUrl: null, issueUrl: null, prState: null, ...t } as TaskInfo} neededBy={neededBy} />);
    return { html, text: html.replace(/<!-- -->|<[^>]+>/g, "") };
  };
  const pr = { prUrl: "https://github.com/me/x/pull/6" };
  const issue = { issueUrl: "https://github.com/me/x/issues/3" };

  it("says what stays open on GitHub", () => {
    expect(ask({}).text).toBe("Delete this task?");
    expect(ask({}, 2).text).toBe("Delete this task? 2 tasks wait for it and will stop waiting.");
    expect(ask(pr, 1).text).toBe("Delete this task? One task waits for it and will stop waiting. Its pull request #6 stays open on GitHub.");
    expect(ask(pr).html).toContain('href="https://github.com/me/x/pull/6"');
    expect(ask({ ...pr, ...issue }).text).toBe("Delete this task? Its pull request #6 and issue #3 stay open on GitHub.");
    expect(ask({ ...pr, ...issue, state: "done", prState: "merged" }).text).toBe("Delete this task?");
    expect(ask({ ...issue, state: "todo" }).text).toBe("Delete this task? Its issue #3 stays open on GitHub.");
  });
});

describe("the Overview tab", () => {
  const table = { id: 1, checker: "chair", maxRounds: 3, seats: [] } as unknown as TableInfo;
  const task = { id: 4, tableId: 1, title: "T", details: "", acceptance: [], dependsOn: [], seat: "claude", round: 1, checker: null, running: false, createdAt: "", updatedAt: "" } as unknown as TaskInfo;
  const overview = (t: Partial<TaskInfo>) =>
    renderToStaticMarkup(
      <QueryClientProvider client={new QueryClient()}>
        <Overview table={table} tasks={[]} task={{ ...task, ...t }} onClose={() => {}} onSelect={() => {}} />
      </QueryClientProvider>,
    );

  it("offers no move and no delete while the task is being checked", () => {
    const html = overview({ state: "checking" });
    expect(html).toContain("Stop the check to move this task by hand.");
    expect(html).toMatch(/disabled="" title="Stop the check first"/);
    expect(overview({ state: "working", running: true })).toContain("Stop the run to move this task by hand.");
    expect(overview({ state: "review" })).not.toContain('disabled=""');
  });

  it("names the way back to To do", () => {
    const html = overview({ state: "failed" });
    expect(html).toContain(">Back to To do<");
    expect(html).toContain(">To done<");
  });
});
