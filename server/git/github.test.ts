import { describe, expect, it } from "vitest";
import { summarizeCi } from "./github.js";

describe("GitHub's checks on a commit", () => {
  const run = (name: string, status: string, conclusion: string | null = null) => ({ name, status, conclusion });

  it("passes only when every check finished well", () => {
    expect(summarizeCi({ check_runs: [run("test", "completed", "success"), run("lint", "completed", "skipped")] }, { statuses: [] })).toEqual({ state: "passed", failing: [] });
    expect(summarizeCi({ check_runs: [run("test", "in_progress")] }, null).state).toBe("pending");
    expect(summarizeCi({ check_runs: [] }, { statuses: [{ context: "vercel", state: "pending" }] }).state).toBe("pending");
  });

  it("a failure wins over pending, and names what failed", () => {
    expect(summarizeCi({ check_runs: [run("test", "completed", "failure"), run("build", "queued")] }, { statuses: [{ context: "vercel", state: "error" }] })).toEqual({
      state: "failed",
      failing: ["test", "vercel"],
    });
  });

  it("no checks at all is 'none'", () => {
    expect(summarizeCi({ check_runs: [] }, { statuses: [] }).state).toBe("none");
    expect(summarizeCi(null, null).state).toBe("none");
  });
});
