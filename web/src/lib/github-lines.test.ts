import { describe, expect, it } from "vitest";
import { githubLines } from "./github-lines.ts";

describe("the lines about GitHub", () => {
  it("say that merges go unseen, and don't call that business as usual", () => {
    const signedOut = "The GitHub CLI is signed out. Run gh auth login in a terminal.";
    expect(githubLines({ githubError: null, issuesSync: true, issuesError: null })).toEqual([]);
    expect(githubLines({ githubError: null, issuesSync: true, issuesError: "HTTP 500" })).toEqual(["GitHub Issues sync didn't work: HTTP 500. Tasks carry on as usual."]);
    expect(githubLines({ githubError: signedOut, issuesSync: false, issuesError: "old" })).toEqual([`Roundtable can't read your pull requests on GitHub, so it doesn't see when one is merged. ${signedOut}`]);
    expect(githubLines({ githubError: signedOut, issuesSync: true, issuesError: "HTTP 401" })[1]).toBe("GitHub Issues sync didn't work: HTTP 401.");
  });
});
