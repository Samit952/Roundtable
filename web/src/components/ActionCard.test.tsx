import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { CheckInfo, PlanInfo, TableInfo, TaskInfo } from "../../../shared/types.ts";
import { setDraft } from "../lib/drafts.ts";
import { keys } from "../useTableEvents.ts";
import { subline } from "./TaskList.tsx";
import { ActionCard, CheckingNote } from "./ActionCard.tsx";

const table = { id: 1, checker: "chair", maxRounds: 3, chairSeat: "claude", baseBranch: "main", seats: [] } as unknown as TableInfo;
const task = { id: 4, tableId: 1, title: "T", seat: "claude", state: "needs_you", round: 1, runId: 1, checker: null, prUrl: null, pushHold: null, dependsOn: [] } as unknown as TaskInfo;
const client = (t: TaskInfo, check?: Partial<CheckInfo>) => {
  const qc = new QueryClient();
  if (check) qc.setQueryData(keys.checks(t.id), [{ id: 1, runId: t.runId, source: "check", kind: "chair", round: 1, command: null, commandPassed: null, commandOutput: null, pass: null, problems: [], feedback: null, error: null, ...check }]);
  qc.setQueryData(keys.suggestedCheck(1), "npm.cmd test");
  return qc;
};
const card = (t: TaskInfo, at: TableInfo = table, check?: Partial<CheckInfo>) =>
  renderToStaticMarkup(
    <QueryClientProvider client={client(t, check)}>
      <ActionCard table={at} task={t} tasks={[t]} />
    </QueryClientProvider>,
  );

describe("the card of a task in Needs you", () => {
  it("offers Approve", () => {
    expect(card(task)).toContain("Approve and open the PR");
  });

  it("shows an Approve or a commit that you pressed before, or in another window", () => {
    const html = card({ ...task, pressed: "approve" });
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*aria-busy="true"[^>]*>(?:(?!<\/button>).)*Opening the pull request/);
    expect(html).toContain(">Stop</button>");
    expect(html).not.toContain("Approve and open the PR");
    expect(subline({ ...task, pressed: "approve" }, [])?.text).toBe("You approved it. It's being finished");
    expect(card({ ...task, pressed: "commit" }, table, { error: "x" })).toContain("Getting ready");
  });

  it("says that the Chair wants your call only when it judged the work", () => {
    expect(card(task, table, { pass: false, problems: ["The logo is missing"] })).toContain("Round 1 of 3 is done. The Chair wants your call.");
    const cutOff = card(task, table, { error: "Roundtable stopped while checking this." });
    expect(cutOff).toContain("The Chair couldn&#x27;t check round 1. Your call.");
    expect(cutOff).toContain("Check again");
    expect(card(task, table, { runId: 0 })).toContain("Round 1 wasn&#x27;t checked. Your call.");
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

describe("the card of a task in To do", () => {
  const waiting = { ...task, state: "todo", queued: false, dependsOn: [3] } as TaskInfo;

  it("says that a task waiting for another one's files goes on by itself", () => {
    expect(card(waiting)).toContain("It can start once that one is done.");
    expect(card(waiting, table, { pass: false, kind: "wait" })).toContain("It goes on by itself once that one is done.");
  });
});

describe("a task that waits for others", () => {
  const seats = [{ seat: "claude", role: "", enabled: true }];
  const with3 = (t: Partial<TaskInfo>, fills: Partial<PlanInfo>[] = [], check?: Partial<CheckInfo>) => {
    const me = { ...task, queued: false, dependsOn: [3], runId: check ? 1 : null, ...t } as TaskInfo;
    const qc = client(me, check);
    qc.setQueryData(keys.chat(1), { messages: [], plans: fills });
    return renderToStaticMarkup(
      <QueryClientProvider client={qc}>
        <ActionCard table={{ ...table, seats } as unknown as TableInfo} task={me} tasks={[me, { ...task, id: 3, state: "review" }]} />
      </QueryClientProvider>,
    );
  };

  it("has no Start before they are done, also with one line or after it failed", () => {
    for (const t of [{ state: "todo", chairFills: true }, { state: "todo" }, { state: "failed" }] as Partial<TaskInfo>[]) {
      expect(with3(t)).toContain("It can start once that one is done.");
      expect(with3(t)).not.toMatch(/Start (as it is|with|now)|>Retry</);
      expect(with3({ ...t, dependsOn: [] })).toMatch(/Start as it is|>Start<|>Retry</);
    }
    expect(with3({ state: "todo", chairFills: true })).toContain("Ask the Chair");
  });

  it("says who starts it", () => {
    expect(with3({ state: "todo" })).toContain("Waits for #3, then you start it");
    expect(with3({ state: "todo", queued: true })).toContain("Queued behind #3");
    expect(with3({ state: "todo" }, [], { pass: false, kind: "wait" })).toContain(">Waits for #3<");
  });

  it("says why the Chair couldn't fill it in, until you ask again", () => {
    const fill = (id: number, status: PlanInfo["status"], goal = "Fill in #4 and #5") => ({ id, kind: "fill", status, goal, draft: null, error: status === "failed" ? "Claude Code said: Overloaded" : null }) as Partial<PlanInfo>;
    const one = { state: "todo", chairFills: true, dependsOn: [] } as Partial<TaskInfo>;
    expect(with3(one, [fill(1, "failed")])).toContain("The Chair couldn&#x27;t fill it in. Claude Code said: Overloaded");
    expect(with3(one, [fill(1, "failed"), fill(2, "planning")])).not.toContain("Overloaded");
    expect(with3(one, [fill(1, "failed"), fill(2, "cancelled")])).not.toContain("Overloaded");
    expect(with3(one, [fill(1, "failed", "Fill in #40")])).not.toContain("Overloaded");
  });
});

describe("the card of a task whose AI is out of usage", () => {
  it("is a whole sentence when nobody knows when it comes back", () => {
    const qc = client(task);
    qc.setQueryData(keys.usage, { seats: {}, out: { claude: { until: null, reason: "", manual: false } }, stopAt: 90, setup: { claude: { status: "ok" }, agy: { status: "ok" }, codex: { status: "ok" } } });
    const html = renderToStaticMarkup(
      <QueryClientProvider client={qc}>
        <ActionCard table={{ ...table, limitFallback: "ask" }} task={{ ...task, state: "waiting_for_limit", limitFallback: null }} tasks={[]} />
      </QueryClientProvider>,
    );
    expect(html).toContain("Claude Code is out of usage until its limit resets.");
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

describe("a card about tests", () => {
  const review = { ...task, state: "review", prUrl: "https://github.com/me/demo/pull/5" } as TaskInfo;

  it("says when finished work was never tested, and offers the project's own test script", () => {
    const html = card(review, { ...table, checkCommand: null }, { pass: true });
    expect(html).toContain("No tests were run: this table has no check command.");
    expect(html).toContain("Run npm.cmd test after every task");
    const later = card(review, { ...table, checkCommand: "npm.cmd test" }, { pass: true });
    expect(later).toContain("No tests were run on this work");
    expect(later).not.toContain("after every task");
    expect(card(review, { ...table, checkCommand: "npm.cmd test" }, { pass: true, command: "npm.cmd test", commandPassed: true })).not.toContain("No tests were run");
  });

  it("lets you check the same work again when the check couldn't be made", () => {
    const html = card(task, table, { command: "npm ci", commandPassed: false, commandOutput: "ENOTFOUND", error: "Installing the project's packages failed" });
    expect(html).toContain("Round 1 couldn&#x27;t be tested. Your call.");
    expect(html).toContain("ENOTFOUND");
    expect(html).toContain("Check again");
    expect(card(task, table, { command: "npm test", commandPassed: false, pass: false })).not.toContain("Check again");
  });
});

describe("the feedback box", () => {
  it("still holds what you typed when the card is drawn again, over several lines", () => {
    setDraft("feedback:4", "Fix these:\n1. the logo");
    expect(card(task)).toMatch(/<textarea[^>]*>Fix these:\n1\. the logo<\/textarea>/);
    // In Review it's open again, since you were already writing.
    expect(card({ ...task, state: "review", prUrl: "https://github.com/me/x/pull/2" })).toContain("Fix these:");
    setDraft("feedback:4", undefined);
    expect(card(task)).not.toContain("Fix these:");
  });

  it("says when the feedback is too long, and doesn't send it", () => {
    setDraft("feedback:4", "x".repeat(8001));
    const html = card(task);
    expect(html).toContain("1 character too many. 8,000 is the most.");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>(?:(?!<\/button>).)*Send feedback/);
    setDraft("feedback:4", undefined);
  });
});

describe("the card of a task being checked", () => {
  const note = (t: Partial<TableInfo>) => renderToStaticMarkup(<CheckingNote table={{ ...table, ...t }} task={{ ...task, state: "checking" }} />);

  it("is a whole sentence with and without a check command", () => {
    expect(note({ checkCommand: null })).toContain(">The Chair reviews the result.<");
    expect(note({ checkCommand: null, checker: "me" })).toContain(">It comes to you.<");
    expect(note({ checkCommand: "npm test" })).toContain(">npm test runs first, then the Chair reviews the result.<");
    expect(note({ checkCommand: "npm test", checker: "me" })).toContain(">npm test runs first, then it comes to you.<");
  });
});
