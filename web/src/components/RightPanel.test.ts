import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SEAT_INFO, type SeatOut, type SeatUsage, type TableInfo } from "../../../shared/types.ts";
import type { SeatProblem } from "../../../shared/usable.ts";
import { keys } from "../useTableEvents.ts";
import { LimitRow, Notes, RETURN_TIMES, SeatCard, todayText } from "./RightPanel.tsx";

describe("the card of an AI", () => {
  const card = (problem: SeatProblem | null, chairSeat = "codex", reading: SeatUsage | null = null, alertAt = 75) =>
    renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client: new QueryClient() },
        createElement(SeatCard, {
          table: { id: 1, chairSeat } as TableInfo,
          config: { seat: "claude", role: SEAT_INFO.claude.defaultRole, enabled: true, model: "auto", effort: "auto" },
          tasks: [],
          problem,
          runsToday: 0,
          chairToday: 0,
          reading,
          out: null,
          alertAt,
          stopAt: 90,
          onSelect: () => undefined,
        }),
      ),
    );

  it("says that it isn't signed in, with the command, and never OK", () => {
    const html = card({ why: "signed-out", text: "Claude Code isn't signed in.", fix: "claude auth login", fixIsCommand: true });
    expect(html).toContain("Not signed in.");
    expect(html).toContain("claude auth login");
    expect(html).not.toMatch(/OK|I hit the limit/);
    expect(card(null)).toContain("OK");
  });

  it("says what the table can't do without it when it is the Chair", () => {
    expect(card({ why: "signed-out", text: "" }, "claude")).toContain("It can&#x27;t plan or check");
  });

  it("names the date of a reset that is a week away", () => {
    const at = (days: number) => ({ weekly: { pct: 80, reset: false, resetsAt: new Date(Date.now() + days * 86_400_000 - 60_000).toISOString() }, fiveHour: null, readAt: new Date().toISOString(), source: "" });
    expect(card(null, "codex", at(7))).toMatch(/Resets \w{3}, \w{3} \d+, /);
    expect(card(null, "codex", at(2))).toMatch(/Resets \w{3} \d+:/);
  });
});

describe("todayText", () => {
  it("counts the Chair's calls next to the runs", () => {
    expect(todayText(undefined, 0)).toBe("Counting runs");
    expect(todayText(1, 0)).toBe("1 run today");
    expect(todayText(0, 1)).toBe("0 runs and 1 Chair call today");
    expect(todayText(4, 12)).toBe("4 runs and 12 Chair calls today");
  });
});

describe("a seat that is out of usage", () => {
  const row = (out: SeatOut) => renderToStaticMarkup(createElement(QueryClientProvider, { client: new QueryClient() }, createElement(LimitRow, { seat: "claude", out })));

  it("can be out for a weekly limit, up to what the server takes, with the date", () => {
    const days = RETURN_TIMES.map((r) => r.ms / 86_400_000);
    expect(days.filter((d) => d > 1)).toEqual([3, 7]);
    const until = new Date(Date.now() + 7 * 86_400_000);
    const day = until.toLocaleDateString(undefined, { month: "short", day: "numeric" });
    expect(row({ until: until.toISOString(), reason: "", manual: true })).toMatch(new RegExp(`Out until .*${day}`));
  });

  it("offers It's back, whether you, a run or a full meter says it is out", () => {
    expect(row({ until: "2027-01-04T21:00:00.000Z", reason: "You said it hit its limit", manual: true })).toContain("It&#x27;s back");
    expect(row({ until: "2027-01-04T21:00:00.000Z", reason: "Weekly usage at 100%", manual: false })).toContain("It&#x27;s back");
  });
});

describe("the notes", () => {
  it("offers all of them by their real number", () => {
    const client = new QueryClient();
    const notes = Array.from({ length: 50 }, (_, i) => ({ id: 61 - i, tableId: 1, taskId: null, runId: null, seat: "claude", text: `Note ${61 - i}`, createdAt: "" }));
    client.setQueryData([...keys.notes(1), false], { notes, total: 61 });
    const html = renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(Notes, { table: { id: 1 } as TableInfo })));
    expect(html).toContain("Show all 61");
    expect(html.match(/Note \d+</g)).toHaveLength(5);
  });
});
