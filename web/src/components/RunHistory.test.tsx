import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { RunEvent, RunInfo } from "../../../shared/types.ts";
import { keys } from "../useTableEvents.ts";
import { RunHistory } from "./RunHistory.tsx";
import { RunLog } from "./RunLog.tsx";

const run = (id: number) =>
  ({ id, taskId: 4, seat: "claude", model: null, effort: null, routeWhy: null, status: "finished", branch: null, files: [], note: null, error: null, tokens: null, startedAt: "2026-01-02T03:04:05Z", endedAt: null }) as unknown as RunInfo;
const log = (runId: number, lines: number): RunEvent[] => Array.from({ length: lines }, (_, i) => ({ kind: "text", text: `run ${runId} line ${i + 1}.`, id: i + 1, runId, ts: "2026-01-02T03:04:05Z" }));

const page = (node: ReactNode, runs: RunInfo[], lines: number) => {
  const client = new QueryClient();
  client.setQueryData(keys.runs(4), runs);
  for (const r of runs) client.setQueryData(keys.runEvents(r.id), log(r.id, lines));
  return renderToStaticMarkup(<QueryClientProvider client={client}>{node}</QueryClientProvider>);
};

describe("the logs of a task's runs", () => {
  it("draws the log of the run that is open, not of the closed ones", () => {
    const html = page(<RunHistory taskId={4} hasRuns />, [run(3), run(2), run(1)], 5);
    expect(html.match(/<details/g)).toHaveLength(3);
    expect(html).toContain("run 3 line 5.");
    expect(html).not.toContain("run 2 line");
    expect(html).not.toContain("run 1 line");
  });

  it("draws the last lines of a long log, and offers the ones before", () => {
    const html = page(<RunLog runId={1} running={false} label="Log" />, [run(1)], 1200);
    expect(html.match(/ line \d+\./g)).toHaveLength(500);
    expect(html).toContain("run 1 line 1200.");
    expect(html).toContain("Show the 700 lines before");
    expect(page(<RunLog runId={1} running={false} label="Log" />, [run(1)], 500)).not.toContain("lines before");
  });
});
