import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { TableInfo } from "../../../shared/types.ts";
import { RunLog } from "../components/RunLog.tsx";
import { keys } from "../useTableEvents.ts";
import { TablePage } from "./TablePage.tsx";

const table = { id: 1, name: "Site", path: "/work/site", baseBranch: "main", githubRepo: null, seats: [], chairSeat: "claude", planModel: "haiku", maxRounds: 3 } as unknown as TableInfo;

/** Like a refresh that failed after the first load worked. */
function client(data: [readonly unknown[], unknown][], failed: readonly unknown[]): QueryClient {
  const qc = new QueryClient();
  for (const [key, value] of data) qc.setQueryData(key, value);
  qc.getQueryCache().find({ queryKey: failed })?.setState({ status: "error", error: new Error("Can't reach the Roundtable server.") });
  return qc;
}
const draw = (qc: QueryClient, what: React.ReactNode) => renderToStaticMarkup(<QueryClientProvider client={qc}>{what}</QueryClientProvider>);

describe("a refresh that failed", () => {
  it("leaves the board on the screen", () => {
    vi.stubGlobal("document", { documentElement: { dataset: {} } }); // the theme button reads it
    const qc = client([[keys.table(1), table], [keys.tasks(1), []], [keys.chat(1), { messages: [], plans: [] }]], keys.table(1));
    const html = draw(qc, <TablePage id={1} task={null} tab={null} plan={null} />);
    expect(html).not.toContain("Back to the welcome page");
    expect(html).toContain("New task");
    expect(html).toContain("chat-input");
    vi.unstubAllGlobals();
  });

  it("leaves the log on the screen, with the reason under it", () => {
    const line = { id: 1, ts: "2026-01-01T00:00:00Z", kind: "text", text: "Changed the footer" };
    const html = draw(client([[keys.runEvents(3), [line]]], keys.runEvents(3)), <RunLog runId={3} running={false} label="Log" />);
    expect(html).toContain("Changed the footer");
    expect(html).toContain("Can&#x27;t reach the Roundtable server.");
  });
});
