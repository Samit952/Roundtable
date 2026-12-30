import { describe, expect, it } from "vitest";
import { copyLabel, copyText } from "./copy.ts";

describe("a Copy button", () => {
  it("says when the browser didn't copy", async () => {
    expect(await copyText("x", undefined)).toBe(false);
    expect(await copyText("x", { writeText: () => Promise.reject(new Error("Write permission denied.")) })).toBe(false);
    expect(copyLabel("failed", "Copy topic")).toBe("Couldn't copy");
  });

  it("copies and says so", async () => {
    let got = "";
    expect(await copyText("npm.cmd", { writeText: (t) => Promise.resolve(void (got = t)) })).toBe(true);
    expect(got).toBe("npm.cmd");
    expect([copyLabel("copied", "Copy"), copyLabel("idle", "Copy")]).toEqual(["Copied", "Copy"]);
  });
});
