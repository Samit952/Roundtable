import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { CheckInfo, TableInfo, TaskInfo, TaskState } from "../../../shared/types.ts";
import { keys } from "../useTableEvents.ts";
import { CheckHistory } from "./Checks.tsx";

const table = { id: 1, checker: "chair" } as TableInfo;
const check = (id: number, c: Partial<CheckInfo>) => ({ id, source: "check", kind: "chair", checker: "chair", round: 1, pass: null, problems: [], unseen: [], feedback: null, error: null, sent: false, createdAt: "", ...c }) as CheckInfo;
/** The tab's text, for a task in this state with these checks, newest first. */
const tab = (state: TaskState, ...checks: CheckInfo[]) => {
  const client = new QueryClient();
  client.setQueryData(keys.checks(4), checks);
  const html = renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <CheckHistory table={table} task={{ id: 4, state, runId: 1, checker: null } as TaskInfo} />
    </QueryClientProvider>,
  );
  return html.slice(html.indexOf("</label>")).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
};

describe("the Checks tab", () => {
  it("says that a check waits for you only while it does", () => {
    expect(tab("checking", check(1, {}))).toBe("Round 1 Being checked");
    expect(tab("needs_you", check(1, { checker: "me" }))).toBe("Round 1 Waiting for you");
    const answered = tab("working", check(2, { source: "user", kind: "user", checker: "me", pass: false, feedback: "A bigger logo" }), check(1, { checker: "me" }));
    expect(answered).toContain("Round 1 You sent feedback");
    expect(answered).not.toContain("Waiting for you");
    expect(tab("failed", check(1, {}))).toBe("Round 1 No verdict");
  });

  it("says that feedback was sent only when an AI was given it", () => {
    const fail = { pass: false, feedback: "Give the logo its own row." };
    expect(tab("working", check(1, { ...fail, sent: true }))).toContain("Feedback sent: Give the logo");
    expect(tab("needs_you", check(1, fail))).toContain("Suggested feedback, not sent: Give the logo");
    expect(tab("waiting_for_limit", check(1, fail))).toContain("Feedback for the next round: Give the logo");
    expect(tab("review", check(2, { pass: true, checker: "me" }), check(1, fail))).toContain("Feedback, not sent: Give the logo");
  });
});
