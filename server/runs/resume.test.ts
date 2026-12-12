import { describe, expect, it } from "vitest";
import { MAX_RESUMES, WAKE_WINDOW_MS, resumeDecision, type ResumeInput } from "./resume.js";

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
