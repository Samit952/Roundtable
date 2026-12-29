import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { SeatOut } from "../../../shared/types.ts";
import { LimitRow } from "./RightPanel.tsx";

describe("a seat that is out of usage", () => {
  const row = (out: SeatOut) => renderToStaticMarkup(createElement(QueryClientProvider, { client: new QueryClient() }, createElement(LimitRow, { seat: "claude", out })));

  it("offers It's back, whether you, a run or a full meter says it is out", () => {
    expect(row({ until: "2027-01-04T21:00:00.000Z", reason: "You said it hit its limit", manual: true })).toContain("It&#x27;s back");
    expect(row({ until: "2027-01-04T21:00:00.000Z", reason: "Weekly usage at 100%", manual: false })).toContain("It&#x27;s back");
  });
});
