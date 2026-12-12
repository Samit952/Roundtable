// All the fake data lives here. Nothing in the prototype talks to a server or an AI.
// Edit this file to change what the screen shows.

import type { Alert, ChatMessage, Note, Plan, PlanTask, Seat, Table, Task } from "../types";

export const table: Table = {
  name: "AI-News-Website",
  repo: "Samit952/AI-News-Website",
  branch: "main",
  openPrs: 2,
};

export const otherTables = ["AI-News-Website", "Roundtable"];

export const seats: Seat[] = [
  {
    id: "claude",
    name: "Claude Code",
    role: "Website and app code",
    mode: "automatic",
    enabled: true,
    signedIn: true,
    isChair: true,
    canMeasure: true,
    windows: [
      { label: "5-hour", usedPct: 58, resetsAt: "in 2 h 10 min" },
      { label: "Weekly", usedPct: 77, resetsAt: "Tue 9:00 AM" },
    ],
    runsToday: 19,
    outUntil: null,
  },
  {
    id: "agy",
    name: "Antigravity CLI",
    role: "Videos, media scripts, Gemini-model work",
    mode: "automatic",
    enabled: true,
    signedIn: true,
    canMeasure: true,
    windows: [
      { label: "5-hour", usedPct: 100, resetsAt: "in 1 h 50 min" },
      { label: "Weekly", usedPct: 46, resetsAt: "Mon 7:00 AM" },
    ],
    runsToday: 34,
    outUntil: "in 1 h 50 min",
  },
  {
    id: "agy-app",
    name: "Antigravity app",
    role: "Hands-on media work you steer",
    mode: "hands-on",
    enabled: true,
    signedIn: true,
    canMeasure: false,
    outUntil: null,
  },
  {
    id: "gemini-app",
    name: "Gemini app",
    role: "Research, ideas, captions",
    mode: "handoff",
    enabled: true,
    signedIn: "n/a",
    canMeasure: false,
    outUntil: null,
  },
  {
    id: "chatgpt",
    name: "ChatGPT",
    role: "Small extra jobs",
    mode: "handoff",
    enabled: false,
    signedIn: "n/a",
    canMeasure: false,
    outUntil: null,
  },
];

const prUrl = (n: number) => `https://github.com/${table.repo}/pull/${n}`;

export const tasks: Task[] = [
  {
    id: 16,
    title: "Speed up homepage image loading",
    details: "Serve article thumbnails as WebP with width hints and lazy-load everything below the fold.",
    seat: "claude",
    state: "working",
    acceptance: ["Thumbnails are WebP with srcset", "Images below the fold load lazily", "npm run check passes"],
    round: 1,
    maxRounds: 3,
    branch: "rt/16-speed-up-homepage-images",
    dependsOn: [],
    checker: "chair",
    checks: [],
    whyThisSeat: "Website code is Claude Code's lane, and it has 42% of its 5-hour window left.",
    updated: "now",
    issue: { number: 33, imported: false },
    log: [
      { t: "22:41:02", kind: "info", text: "Run 1 started in worktree task-16 (rt/16-speed-up-homepage-images)" },
      { t: "22:41:04", kind: "seat", text: "Reading .roundtable/TASK.md and .roundtable/CONTEXT.md" },
      { t: "22:41:09", kind: "tool", text: "Read src/components/ArticleCard.tsx" },
      { t: "22:41:13", kind: "tool", text: "Read src/lib/images.ts" },
      { t: "22:41:20", kind: "seat", text: "Thumbnails are full-size JPEGs. I'll add a WebP pipeline and srcset." },
      { t: "22:41:31", kind: "tool", text: "Edit src/lib/images.ts (+38 −6)" },
    ],
    diff: [
      { file: "src/lib/images.ts", add: 38, del: 6 },
      { file: "src/components/ArticleCard.tsx", add: 12, del: 4 },
    ],
  },
  {
    id: 17,
    title: "Write the weekly AI news summary page",
    details: "A /weekly page that lists this week's top 10 stories with one-line takeaways.",
    seat: "agy",
    state: "checking",
    acceptance: ["/weekly lists 10 stories", "Each story has a one-line takeaway", "Linked from the header"],
    round: 1,
    maxRounds: 3,
    branch: "rt/17-weekly-summary-page",
    dependsOn: [],
    checker: "chair",
    checks: [],
    updated: "2 min ago",
    log: [
      { t: "22:30:12", kind: "info", text: "Run 1 started in worktree task-17" },
      { t: "22:36:40", kind: "seat", text: "Added src/pages/weekly.tsx and a header link." },
      { t: "22:37:02", kind: "info", text: "Run 1 finished. Handing to the check loop." },
      { t: "22:37:03", kind: "check", text: "npm ci (worktree has no node_modules)" },
      { t: "22:38:15", kind: "check", text: "npm.cmd run check" },
    ],
    diff: [
      { file: "src/pages/weekly.tsx", add: 96, del: 0 },
      { file: "src/components/Header.tsx", add: 3, del: 0 },
    ],
  },
  {
    id: 15,
    title: "Fix dark-mode contrast on article cards",
    details: "Card titles and dates are hard to read in dark mode. Bring every text color to WCAG AA.",
    seat: "claude",
    state: "needs_you",
    acceptance: [
      "Card title and date meet 4.5:1 contrast in dark mode",
      "Light mode looks the same as before",
      "npm run check passes",
    ],
    round: 3,
    maxRounds: 3,
    branch: "rt/15-dark-mode-card-contrast",
    issue: { number: 29, imported: true },
    dependsOn: [],
    checker: "chair",
    whyThisSeat: "CSS and component work fits Claude Code's role.",
    updated: "12 min ago",
    checks: [
      {
        round: 1,
        at: "22:02",
        command: { ok: false, summary: "1 test failed: ArticleCard snapshot changed in light mode" },
        chair: {
          pass: false,
          problems: ["Light mode colors changed too", "Snapshot test fails"],
          feedback: "Scope the new colors to the dark theme only, then update the snapshot.",
        },
      },
      {
        round: 2,
        at: "22:19",
        command: { ok: true, summary: "Typecheck, lint and 48 tests passed" },
        chair: {
          pass: false,
          problems: ["Date text is 4.1:1, still under 4.5:1"],
          feedback: "Use --ink-2 for the date instead of --ink-3.",
        },
      },
      {
        round: 3,
        at: "22:37",
        command: { ok: true, summary: "Typecheck, lint and 48 tests passed" },
        chair: {
          pass: false,
          problems: [
            "Date text now passes at 5.2:1",
            "The category tag is 4.3:1. It wasn't in the done-when list, so I'm not sure it counts",
          ],
          feedback: "Darken the tag background one step, or accept as is.",
        },
      },
    ],
    log: [
      { t: "22:21:40", kind: "info", text: "Round 3: resumed the same session with the Chair's feedback" },
      { t: "22:24:02", kind: "tool", text: "Edit src/styles/tokens.css (+4 −4)" },
      { t: "22:35:10", kind: "info", text: "Run finished. Checking." },
      { t: "22:36:22", kind: "check", text: "npm.cmd run check: passed" },
      { t: "22:37:30", kind: "check", text: "Chair (Sonnet): not a pass, 1 open question" },
      { t: "22:37:31", kind: "warn", text: "3 of 3 rounds used. Waiting for you." },
    ],
    diff: [
      { file: "src/styles/tokens.css", add: 9, del: 5 },
      { file: "src/components/ArticleCard.tsx", add: 2, del: 2 },
      { file: "src/components/__snapshots__/ArticleCard.test.tsx.snap", add: 6, del: 6 },
    ],
  },
  {
    id: 12,
    title: "Add an Instagram link to the footer",
    details: "Link to @aipulse.daily in the footer, next to the other social icons.",
    seat: "claude",
    state: "review",
    acceptance: ["Footer shows an Instagram icon", "It opens the profile in a new tab", "npm run check passes"],
    round: 2,
    maxRounds: 3,
    branch: "rt/12-footer-instagram-link",
    pr: { number: 48, url: prUrl(48), files: 3, additions: 24, deletions: 2 },
    issue: { number: 27, imported: false },
    dependsOn: [],
    checker: "chair",
    updated: "25 min ago",
    checks: [
      {
        round: 1,
        at: "21:51",
        command: { ok: false, summary: "Lint: missing rel=\"noopener\" on external link" },
        chair: { pass: false, problems: ["External link without rel=noopener"], feedback: "Add rel=\"noopener noreferrer\"." },
      },
      {
        round: 2,
        at: "22:03",
        command: { ok: true, summary: "Typecheck, lint and 47 tests passed" },
        chair: { pass: true, problems: [] },
      },
    ],
    log: [
      { t: "22:03:40", kind: "check", text: "Chair (Sonnet): pass" },
      { t: "22:03:44", kind: "info", text: "Pushed rt/12-footer-instagram-link" },
      { t: "22:03:47", kind: "info", text: "Opened PR #48. Waiting for you to merge on GitHub." },
    ],
    diff: [
      { file: "src/components/Footer.tsx", add: 14, del: 1 },
      { file: "src/components/icons/Instagram.tsx", add: 9, del: 0 },
      { file: "src/components/Footer.test.tsx", add: 1, del: 1 },
    ],
  },
  {
    id: 14,
    title: "Draft three caption ideas for tonight's reel",
    details: "Three short Instagram captions for the reel, each under 140 characters, one with a question.",
    seat: "gemini-app",
    state: "working",
    acceptance: ["Three captions", "Each under 140 characters", "One ends with a question"],
    round: 1,
    maxRounds: 3,
    dependsOn: [],
    checker: "chair",
    checks: [],
    updated: "8 min ago",
    log: [
      { t: "22:33:10", kind: "info", text: "Handoff ready. Copy the prompt into the Gemini app." },
      { t: "22:33:11", kind: "info", text: "Waiting for you to paste the answer." },
    ],
    handoffPrompt:
      "You're on the AI-News-Website team (Roundtable).\n\nTask: Draft three caption ideas for tonight's reel.\nDone when:\n- Three captions\n- Each under 140 characters\n- One ends with a question\n\nTeam notes:\n- Claude Code: footer now links Instagram (PR #48)\n- Antigravity CLI: reel script draft in media/reel-dec-11.md\n\nEnd with a short block titled \"## For the team\".",
  },
  {
    id: 13,
    title: "Make tonight's reel: 3 AI headlines",
    details: "A 30-second vertical reel with tonight's three biggest AI headlines, captions burned in.",
    seat: "agy",
    state: "waiting_for_limit",
    acceptance: ["30 seconds, 9:16", "Three headlines with sources on screen", "Saved to media/reels/"],
    round: 0,
    maxRounds: 3,
    dependsOn: [],
    checker: "chair",
    checks: [],
    whyThisSeat: "Video work is the Antigravity CLI's lane.",
    updated: "4 min ago",
    log: [
      { t: "22:44:51", kind: "warn", text: "Antigravity CLI is out of usage (5-hour window at 100%)." },
      { t: "22:44:52", kind: "info", text: "Limit rule is \"Ask me\". Waiting for your choice." },
    ],
  },
  {
    id: 19,
    title: "Set up the newsletter signup form",
    details: "A signup form in the footer that posts to Buttondown.",
    seat: "claude",
    state: "todo",
    acceptance: ["Form validates the email", "Success and error states", "npm run check passes"],
    round: 0,
    maxRounds: 3,
    dependsOn: [16],
    queued: true,
    checker: "chair",
    checks: [],
    updated: "30 min ago",
    log: [],
  },
  {
    id: 18,
    title: "Add an RSS feed",
    details: "",
    seat: null,
    state: "todo",
    acceptance: [],
    round: 0,
    maxRounds: 3,
    dependsOn: [],
    chairWillFill: true,
    checker: "chair",
    checks: [],
    updated: "1 h ago",
    log: [],
  },
  {
    id: 11,
    title: "Fix the mobile nav overlapping the logo",
    details: "On screens under 380px the menu button sits on top of the logo.",
    seat: "claude",
    state: "failed",
    acceptance: ["No overlap at 320px", "npm run check passes"],
    round: 1,
    maxRounds: 3,
    branch: "rt/11-mobile-nav-overlap",
    dependsOn: [],
    checker: "chair",
    checks: [],
    updated: "2 h ago",
    failReason: "Claude Code stopped with an error twice: the worktree's npm ci timed out.",
    log: [
      { t: "20:12:03", kind: "check", text: "npm ci" },
      { t: "20:27:03", kind: "error", text: "npm ci timed out after 15 minutes" },
      { t: "20:27:04", kind: "error", text: "Run failed after 2 retries" },
    ],
  },
  {
    id: 10,
    title: "Move the site to the new color tokens",
    details: "Replace hard-coded colors with tokens from tokens.css.",
    seat: "claude",
    state: "done",
    acceptance: ["No hex colors left in components"],
    round: 1,
    maxRounds: 3,
    pr: { number: 44, url: prUrl(44), files: 14, additions: 120, deletions: 133 },
    dependsOn: [],
    checker: "chair",
    checks: [
      { round: 1, at: "Yesterday", command: { ok: true, summary: "All checks passed" }, chair: { pass: true, problems: [] } },
    ],
    updated: "Yesterday",
    mergedAt: "Yesterday, 6:12 PM",
    log: [{ t: "18:12:40", kind: "info", text: "PR #44 merged on GitHub. Worktree removed." }],
  },
  {
    id: 9,
    title: "Research which AI news sources allow quoting",
    details: "",
    seat: "gemini-app",
    state: "done",
    acceptance: ["A list with each source's quoting rule"],
    round: 1,
    maxRounds: 3,
    dependsOn: [],
    checker: "me",
    checks: [],
    updated: "Wed",
    log: [{ t: "14:02:10", kind: "info", text: "You approved the pasted answer. Saved as a note." }],
  },
];

export const notes: Note[] = [
  { id: 6, at: "12 min ago", seat: "claude", taskId: 15, text: "Dark theme text colors now come from --ink-2. Don't use --ink-3 for text you need to read." },
  { id: 5, at: "25 min ago", seat: "claude", taskId: 12, text: "Footer has an icons/ folder now. Add new social icons there." },
  { id: 4, at: "40 min ago", seat: "agy", taskId: 17, text: "Weekly page pulls from data/stories.json. Keep the takeaway field under 90 characters." },
  { id: 3, at: "1 h ago", seat: "you", text: "Reels go out at 9 PM. Anything for the reel should be done by 8:30." },
  { id: 2, at: "Yesterday", seat: "claude", taskId: 10, text: "All colors are tokens now (src/styles/tokens.css)." },
  { id: 1, at: "Wed", seat: "gemini-app", taskId: 9, text: "Reuters and AP don't allow long quotes. Summarize and link instead." },
];

export const alerts: Alert[] = [
  { id: "agy-5h-100", level: "danger", seat: "agy", text: "Antigravity CLI is out of usage until its 5-hour window resets", at: "4 min ago" },
  { id: "claude-week-75", level: "attention", seat: "claude", text: "Claude Code weekly limit at 75%", at: "1 h ago" },
];

export const chat: ChatMessage[] = [
  { id: 1, from: "you", text: "Add an Instagram link to the footer and make tonight's reel", at: "21:40" },
  {
    id: 2,
    from: "chair",
    text: "Two tasks: Claude Code adds the footer link, the Antigravity CLI makes the reel. Approved at 21:42.",
    at: "21:41",
  },
];

/** What the fake Chair answers for any goal typed in the chat bar. */
export function fakePlanFor(goal: string, id: number): Plan {
  const short = goal.replace(/\s+/g, " ").trim();
  const tasks: PlanTask[] = [
    {
      key: "t1",
      title: titleFrom(short),
      details: `Do the code part of: ${short}`,
      seat: "claude",
      why_this_seat: "Website code is Claude Code's lane, and it has 42% of its 5-hour window left.",
      acceptance: ["Works on desktop and phone", "npm run check passes"],
      depends_on: [],
    },
    {
      key: "t2",
      title: "Write a short post about the change",
      details: "Two lines for Instagram and one for the site's news feed.",
      seat: "gemini-app",
      why_this_seat: "Captions are the Gemini app's lane. The Antigravity CLI is out of usage.",
      acceptance: ["Two Instagram lines", "One news feed line"],
      depends_on: ["t1"],
    },
  ];
  return {
    id,
    goal: short,
    summary: "Two tasks. The post waits for the code, so it can describe what shipped.",
    tasks,
    status: "ready",
  };
}

export function titleFrom(text: string): string {
  const words = text.replace(/\s+/g, " ").trim().split(" ").slice(0, 8).join(" ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Lines the fake running seat "writes" into the live log, one every few seconds. */
export const liveLogScript: { kind: "seat" | "tool" | "info"; text: string }[] = [
  { kind: "tool", text: "Edit src/components/ArticleCard.tsx (+12 −4)" },
  { kind: "tool", text: "Bash npm.cmd run build" },
  { kind: "seat", text: "Build passes. Adding loading=\"lazy\" below the fold." },
  { kind: "tool", text: "Edit src/pages/index.tsx (+6 −2)" },
  { kind: "tool", text: "Bash git commit -m \"Serve WebP thumbnails with srcset\"" },
  { kind: "seat", text: "Checking Lighthouse numbers before I finish." },
  { kind: "tool", text: "Bash npm.cmd run check" },
  { kind: "seat", text: "LCP went from 3.1 s to 1.6 s on the test page." },
];
