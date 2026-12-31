import { describe, expect, it } from "vitest";
import type { TaskInfo } from "../../../shared/types.ts";
import { formFields, newTask, taskPatch } from "./taskEdits.ts";

const others = [{ id: 2 }, { id: 3 }, { id: 7 }];
const task = { id: 4, title: "Footer", details: "old", seat: "claude", acceptance: ["works"], dependsOn: [2], chairFills: false } as unknown as TaskInfo;

describe("saving an edited task", () => {
  it("sends only what you changed", () => {
    expect(taskPatch(task, { title: "Footer links" }, others)).toEqual({ title: "Footer links" });
    expect(taskPatch(task, { seat: null, acceptance: "works\nlooks good" }, others)).toEqual({ seat: null, acceptance: ["works", "looks good"] });
    expect(taskPatch(task, { title: "Footer", details: "old", acceptance: "works\n" }, others)).toEqual({});
  });

  it("leaves what changed meanwhile as it is", () => {
    const edits = { title: "Footer links", waits: { 7: true } };
    const meanwhile = { ...task, details: "new words", dependsOn: [2, 3] };
    expect(formFields(meanwhile, edits)).toMatchObject({ title: "Footer links", details: "new words", dependsOn: [2, 3, 7] });
    expect(taskPatch(meanwhile, edits, others)).toEqual({ title: "Footer links", dependsOn: [2, 3, 7] });
    expect(taskPatch(meanwhile, { waits: { 2: false } }, others)).toEqual({ dependsOn: [3] });
    expect(taskPatch(meanwhile, { waits: { 9: true } }, others)).toEqual({}); // 9 was deleted
  });

  it("is no longer the Chair's to fill in once it has a done-when list", () => {
    const oneLine = { ...task, chairFills: true, acceptance: [] };
    expect(taskPatch(oneLine, { acceptance: "loads fast" }, others)).toEqual({ acceptance: ["loads fast"], chairFills: false });
    expect(taskPatch(oneLine, { title: "Other" }, others)).toEqual({ title: "Other" });
  });
});

describe("a new task", () => {
  const request = "Fix the contact form so that it sends mail again and never touch the billing page";

  it("keeps the whole request when you also fill in Details", () => {
    const t = newTask({ request, details: "Use the existing mailer." }, []);
    expect(t.title).toBe("Fix the contact form so that it sends…");
    expect(t.details).toBe(`${request}\n\nUse the existing mailer.`);
    expect(newTask({ request, title: "Contact form", details: "Use the existing mailer." }, []).details).toBe(`${request}\n\nUse the existing mailer.`);
  });

  it("says a short request once", () => {
    expect(newTask({ request: "fix the footer" }, [])).toEqual({ title: "Fix the footer", details: "", seat: null, acceptance: [], dependsOn: [], chairFills: true });
    expect(newTask({ request: "fix the footer", details: "Use the logo" }, []).details).toBe("Use the logo");
  });

  it("waits only for tasks that are still there", () => {
    expect(newTask({ request: "x", waits: { 1: true, 2: true, 3: false } }, [{ id: 2 }, { id: 3 }]).dependsOn).toEqual([2]);
  });
});
