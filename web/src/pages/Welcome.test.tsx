import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { TableInfo } from "../../../shared/types.ts";
import { ChairStep, aboutFolder } from "./Welcome.tsx";

describe("the Chair step of the welcome page", () => {
  it("names the models this table uses, and the usual ones for the other Chair", () => {
    const table = { chairSeat: "claude", planModel: "opus", checkModel: "fable" } as TableInfo;
    const html = renderToStaticMarkup(<ChairStep chair="codex" setChair={() => undefined} checks={{ kind: "loading" }} seats={[]} table={table} />);
    expect(html).toContain("Plans with Opus, checks with Fable");
    expect(html).not.toContain("Plans with Haiku");
    expect(html).toMatch(/Codex CLI.*Plans with GPT/);
  });
});

describe("a clone that didn't work", () => {
  it("points at the box the answer is about", () => {
    for (const s of ["Enter a folder path", "Use a full path, like C:\\Users\\you\\code\\project", "No folder at C:\\nope", "C:\\code\\repo already exists and isn't empty. Pick another folder, or connect that one instead."]) expect(aboutFolder(s)).toBe(true);
    for (const s of ["Paste a GitHub repo link", "That doesn't look like a GitHub repo link. Use https://github.com/owner/repo", "git clone failed: Repository not found"]) expect(aboutFolder(s)).toBe(false);
  });
});
