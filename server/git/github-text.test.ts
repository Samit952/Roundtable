import { describe, expect, it } from "vitest";
import type { TaskInfo } from "../../shared/types.js";
import { prBody } from "../chair/check.js";
import { git, world } from "../world.kit.js";
import { commitText, githubText } from "./github-text.js";
import { issueBody } from "./issues.js";

/** What GitHub closes on merge, by its own documented words. */
const CLOSES = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?):?\s+(?:#|GH-)\d+/i;
/** Whom GitHub notifies. */
const CALLS = /(?:^|[^\w`])@[a-z\d]/i;

describe("text for GitHub", () => {
  it("links no task number and calls nobody", () => {
    for (const text of ["Fix #2, the footer", "this does not fix #41 yet", "(closes #7)", "resolves GH-3", "@claude do it", "ask @octocat, then\n@someone"]) {
      const out = githubText(text);
      expect(out).not.toMatch(CLOSES);
      expect(out).not.toMatch(CALLS);
      expect(out.replace(/\u200b/g, "")).toBe(text);
      expect(commitText(text)).not.toMatch(CLOSES);
      expect(commitText(text)).not.toMatch(CALLS);
    }
  });

  it("leaves code, addresses, colors and HTML codes as they are", () => {
    for (const text of ["Use `#2` and `@Input()`", "```ts\n@Component({})\n// fix #2\n```", "mail me@example.com", "color #12ab34", "it&#39;s", "https://example.com/a#2x", "npm i pkg@2"]) expect(githubText(text)).toBe(text);
    expect(githubText("```\nfix #2\n```\nfix #2")).toBe("```\nfix #2\n```\nfix #\u200b2");
  });

  it("goes into the pull request, the issue and the commit", async () => {
    const w = world();
    try {
      const t = w.task("Fix #2: the footer");
      w.db.prepare("UPDATE tasks SET details = 'Doesn''t fix #3. Ask @octocat.\n\nFrom GitHub issue #9.', acceptance = '[\"closes #4\"]', issue_number = 9, issue_url = 'https://github.com/me/demo/issues/9' WHERE id = ?").run(t.id);
      const done = await w.run(t.id, `put("a.txt", "a");`);
      expect(done.state).toBe("review");
      expect(git(w.origin, "log", "-1", "--format=%B", w.get(t.id).branch ?? "")).not.toMatch(CLOSES);
      const task = w.get(t.id) as TaskInfo;
      for (const body of [prBody(task, null, "fixes #5, thanks @octocat", 3), issueBody(task)]) {
        expect(body).not.toMatch(CLOSES);
        expect(body).not.toMatch(CALLS);
      }
      // The issue a task came from stays a link.
      expect(prBody(task, null, null, 3)).toContain("From GitHub issue #9.");
      expect(w.prs[0]?.title).not.toMatch(CLOSES);
    } finally {
      w.close();
    }
  });
});
