import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { TableInfo, TaskInfo } from "../../../shared/types.ts";
import { TaskForm } from "./TaskForm.tsx";

const table = { id: 1, seats: [{ seat: "claude", role: "", enabled: true }] } as unknown as TableInfo;
const task = { id: 4, title: "T", details: "D", seat: "claude", state: "todo", running: false, acceptance: [], dependsOn: [] } as unknown as TaskInfo;
const form = (t: TaskInfo) =>
  renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <TaskForm table={table} tasks={[t]} task={t} edits={{}} onEdit={() => undefined} busy={false} error={null} onSave={() => undefined} onCancel={() => undefined} />
    </QueryClientProvider>,
  );

describe("editing a task", () => {
  it("keeps its AI and its text while it is worked on or checked", () => {
    const locked = (html: string) => (html.match(/ disabled=""/g) ?? []).length;
    expect(locked(form(task))).toBe(0);
    for (const t of [{ ...task, state: "working", running: true }, { ...task, state: "checking" }] as TaskInfo[]) {
      expect(locked(form(t))).toBe(4);
      expect(form(t)).toContain("An AI is working on this, or it is being checked.");
    }
  });
});
