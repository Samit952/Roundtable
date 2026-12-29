import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import type { TableInfo } from "../../../shared/types.ts";
import { FolderGone } from "./FolderGone.tsx";

const show = (table: Partial<TableInfo>) =>
  renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <FolderGone table={{ id: 1, path: "C:\\Code\\Site", ...table } as TableInfo} />
    </QueryClientProvider>,
  );

it("asks where the project is only when its folder is gone", () => {
  expect(show({})).toBe("");
  const html = show({ folderGone: true });
  expect(html).toContain("Where is it now?");
  expect(html).toContain("C:\\Code\\Site");
});
