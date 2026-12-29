import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { TableInfo } from "../../../shared/types.ts";
import { ChairStep } from "./Welcome.tsx";

describe("the Chair step of the welcome page", () => {
  it("names the models this table uses, and the usual ones for the other Chair", () => {
    const table = { chairSeat: "claude", planModel: "opus", checkModel: "fable" } as TableInfo;
    const html = renderToStaticMarkup(<ChairStep chair="codex" setChair={() => undefined} checks={{ kind: "loading" }} seats={[]} table={table} />);
    expect(html).toContain("Plans with Opus, checks with Fable");
    expect(html).not.toContain("Plans with Haiku");
    expect(html).toMatch(/Codex CLI.*Plans with GPT/);
  });
});
