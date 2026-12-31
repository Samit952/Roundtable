import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import type { TableInfo } from "../../../shared/types.ts";
import { SettingsBody } from "./Dialogs.tsx";

const show = (githubRepo: string | null) =>
  renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <SettingsBody table={{ id: 1, name: "Site", path: "C:\\Site", githubRepo, baseBranch: "main", autoMerge: false, seats: [], chairSeat: "claude", maxRounds: 3 } as unknown as TableInfo} />
    </QueryClientProvider>,
  );

it("offers Auto-merge only where there are pull requests on GitHub", () => {
  expect(show("me/site")).toContain("Auto-merge");
  expect(show(null)).toContain("Checked by");
  expect(show(null)).not.toContain("Auto-merge");
});
