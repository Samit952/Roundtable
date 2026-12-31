import { homedir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { TaskInfo } from "../../shared/types.js";
import { prBody } from "../chair/check.js";
import { git, world } from "../world.kit.js";
import { commitText, githubText, withoutOwnFolders } from "./github-text.js";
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

describe("folders of your computer", () => {
  it("are left out of text for GitHub, however a program writes them", () => {
    const own = ["C:\\Users\\Kim\\AppData\\Local\\Roundtable\\worktrees\\1\\task-5", "C:\\Code\\Demo Site"];
    const clean = (text: string) => withoutOwnFolders(text, own, "C:\\Users\\Kim");
    expect(clean("Changed C:\\Users\\Kim\\AppData\\Local\\Roundtable\\worktrees\\1\\task-5\\src\\a.ts and `C:/Code/Demo Site/b.ts`.")).toBe("Changed src\\a.ts and `b.ts`.");
    expect(clean("[a](/C:/Users/Kim/AppData/Local/Roundtable/worktrees/1/task-5/a.ts:3), [b](file:///C:/Code/Demo%20Site/b.ts)")).toBe("[a](a.ts:3), [b](b.ts)");
    expect(clean("cd /c/code/demo site && ls c:\\\\code\\\\demo site\\\\x")).toBe("cd . && ls x");
    expect(clean("in C:\\Users\\Kim\\AppData\\Local\\Roundtable\\worktrees\\1\\task-55\\a.ts and /c/Users/kim/Desktop/pic.png")).toBe("in ~\\AppData\\Local\\Roundtable\\worktrees\\1\\task-55\\a.ts and ~/Desktop/pic.png");
    for (const text of ["C:\\Code\\Demo Sites\\x", "https://example.com/c/code/x", "src/a.ts"]) expect(clean(text)).toBe(text);
    expect(withoutOwnFolders("Changed /home/kim/w/task-1/a.ts, /home/kim/x and /home/kimberly/x", ["/home/kim/w/task-1"], "/home/kim")).toBe("Changed a.ts, ~/x and /home/kimberly/x");
    expect(withoutOwnFolders("Look at /etc/hosts", [], "/")).toBe("Look at /etc/hosts");
  });

  it("don't go into the pull request with the AI's note, nor into an issue", async () => {
    const w = world();
    try {
      const t = w.task("Footer");
      await w.run(t.id, `put("footer.html", "1"); console.log(JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "Done.\\n\\n## For the team\\nSee " + path.join(process.cwd(), "footer.html") + " and " + ${JSON.stringify(path.join(w.repo, "README.md"))}, num_turns: 1, session_id: "s1" })); process.exit(0);`);
      expect(w.prs[0]?.body).toContain("See footer.html and README.md");
      expect(w.prs[0]?.body).not.toContain(w.root);
      expect(issueBody({ ...w.get(t.id), details: `Look at ${path.join(w.repo, "a.txt")} and ${path.join(homedir(), "Desktop", "b.txt")}` }, [w.repo])).toMatch(/^Look at a\.txt and ~[\\/]Desktop[\\/]b\.txt\n/);
    } finally {
      w.close();
    }
  });
});
