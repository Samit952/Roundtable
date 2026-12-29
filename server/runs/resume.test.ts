import { describe, expect, it } from "vitest";
import { MAX_RESUMES, WAKE_WINDOW_MS, resumeDecision, type ResumeInput, goesOn, sessionGone, type EarlierRun } from "./resume.js";

const base: ResumeInput = { reason: "restart", taskState: "failed", stopped: false, attempts: 0, hasWorktree: true };

describe("resumeDecision", () => {
  it("resumes a run cut off by a restart", () => {
    expect(resumeDecision(base)).toEqual({ resume: true });
  });

  it("never resumes a run the user stopped", () => {
    expect(resumeDecision({ ...base, stopped: true })).toMatchObject({ resume: false, why: expect.stringContaining("stopped") });
  });

  it("leaves a task that has moved on (Waiting for limit, To do, Review)", () => {
    for (const taskState of ["waiting_for_limit", "todo", "review", "working"] as const) {
      expect(resumeDecision({ ...base, taskState }).resume).toBe(false);
    }
  });

  it("needs the worktree", () => {
    expect(resumeDecision({ ...base, hasWorktree: false })).toMatchObject({ resume: false, why: expect.stringContaining("worktree") });
  });

  it(`gives up after ${MAX_RESUMES} resumes in a row`, () => {
    expect(resumeDecision({ ...base, attempts: MAX_RESUMES - 1 }).resume).toBe(true);
    expect(resumeDecision({ ...base, attempts: MAX_RESUMES })).toMatchObject({ resume: false, why: expect.stringContaining("in a row") });
  });

  it("resumes a run that failed soon after a wake, but not long after", () => {
    expect(resumeDecision({ ...base, reason: "wake-failed", sinceWakeMs: 5_000 }).resume).toBe(true);
    expect(resumeDecision({ ...base, reason: "wake-failed", sinceWakeMs: WAKE_WINDOW_MS + 1 }).resume).toBe(false);
    expect(resumeDecision({ ...base, reason: "wake-failed" }).resume).toBe(false);
  });

  it("resumes a run that went quiet after a wake whenever it is noticed", () => {
    expect(resumeDecision({ ...base, reason: "wake-stalled", sinceWakeMs: WAKE_WINDOW_MS * 3 }).resume).toBe(true);
  });
});

describe("a resumed run that failed", () => {
  const end = { said: "API Error: Connection error.", opened: true, worked: false, limit: false, ended: false };
  it("starts over only when its session is gone", () => {
    expect(sessionGone(end)).toBe(false);
    for (const said of [
      "No conversation found with session ID: 3ce7b656-5aaf-4165-8209-0fb2920c763f",
      "Error: thread/resume failed: no rollout found for thread id 0199a213",
      "conversation b488e917 not found",
      "The session 12 does not exist",
      "Prompt is too long",
    ])
      expect(sessionGone({ ...end, said })).toBe(true);
    // It never got as far as its session, and nothing says why.
    expect(sessionGone({ ...end, said: "", opened: false })).toBe(true);
    expect(sessionGone({ ...end, said: "file not found: session.ts, no session yet", worked: true })).toBe(false);
    expect(sessionGone({ ...end, opened: false, limit: true })).toBe(false);
    expect(sessionGone({ ...end, opened: false, ended: true })).toBe(false);
  });
});

describe("a plain start after a run that was cut off", () => {
  const run = (o: Partial<EarlierRun> = {}): EarlierRun => ({ seat: "claude", status: "failed", sessionId: "s", pickup: false, limit: false, ...o });
  it("goes on with that work", () => {
    expect(goesOn([], "claude")).toBeNull();
    expect(goesOn([run({ status: "finished" }), run()], "claude")).toBeNull();
    // It never got as far as an AI at work.
    expect(goesOn([run({ sessionId: null })], "claude")).toBeNull();
    for (const status of ["failed", "stopped", "interrupted"] as const) expect(goesOn([run({ status })], "claude")).toBe("resume");
    expect(goesOn([run()], "codex")).toBe("taken-over");
  });
  it("leaves a session that broke off twice by itself", () => {
    expect(goesOn([run(), run()], "claude")).toBe("fresh");
    expect(goesOn([run(), run({ sessionId: "other" })], "claude")).toBe("resume");
    expect(goesOn([run({ limit: true }), run({ limit: true })], "claude")).toBe("resume");
    expect(goesOn([run({ pickup: true }), run({ pickup: true }), run()], "claude")).toBe("resume");
    expect(goesOn([run({ status: "stopped" }), run()], "claude")).toBe("resume");
  });
});
