import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import type { TaskInfo } from "../../../shared/types.ts";
import { sendDraft, setDraft } from "../lib/drafts.ts";
import { UnsavedEdit, UnsentFeedback } from "./Middle.tsx";

const task = { id: 9, title: "Footer", details: "old", seat: "claude", acceptance: [], dependsOn: [], state: "done" } as unknown as TaskInfo;
const edit = () => renderToStaticMarkup(<UnsavedEdit task={task} tasks={[task]} onOpen={() => undefined} />);

afterEach(() => {
  setDraft("edit:9", undefined);
  setDraft("feedback:9", undefined);
});

describe("under a task's header", () => {
  it("says when changes to the task aren't saved yet", () => {
    expect(edit()).toBe("");
    setDraft("edit:9", { title: "Footer" }); // the same words as before
    expect(edit()).toBe("");
    setDraft("edit:9", { title: "Footer links" });
    expect(edit()).toContain("Your changes to this task aren&#x27;t saved yet.");
  });

  it("says why a save was refused, also when the details were closed by then", async () => {
    const edits = { details: "too many words" };
    setDraft("edit:9", edits);
    await sendDraft("edit:9", edits, () => Promise.reject(new Error("The details are too long")));
    expect(edit()).toContain("weren&#x27;t saved: The details are too long");
  });

  it("shows feedback you were still writing when the task was done", () => {
    setDraft("feedback:9", "one more thing");
    expect(renderToStaticMarkup(<UnsentFeedback task={task} />)).toContain("one more thing");
  });
});
