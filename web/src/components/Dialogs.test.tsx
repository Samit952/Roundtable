import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { TableInfo } from "../../../shared/types.ts";
import { SeatRoles } from "./Dialogs.tsx";

describe("the roles in Table settings", () => {
  it("has a box for each AI with its role, also for one that is off", () => {
    const seats = [
      { seat: "claude", role: "Website code", enabled: true, model: "auto", effort: "auto" },
      { seat: "codex", role: "", enabled: false, model: "auto", effort: "auto" },
    ];
    const html = renderToStaticMarkup(
      <QueryClientProvider client={new QueryClient()}>
        <SeatRoles table={{ id: 1, seats } as unknown as TableInfo} onSave={() => Promise.resolve()} />
      </QueryClientProvider>,
    );
    expect(html).toMatch(/<input[^>]*id="role-claude"[^>]*value="Website code"/);
    expect(html).toMatch(/<input[^>]*id="role-codex"[^>]*placeholder="Second coder/);
  });
});
