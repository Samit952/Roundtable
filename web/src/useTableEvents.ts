// Live updates of the open table: which data each event makes stale. The line itself is in lib/live.ts.
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import type { ServerEvent } from "../../shared/types.ts";
import { ApiError, api } from "./api.ts";
import { keepLive, type LiveStatus } from "./lib/live.ts";

export const keys = {
  tables: ["tables"] as const,
  table: (id: number) => ["table", id] as const,
  suggestedCheck: (tableId: number) => ["suggestedCheck", tableId] as const,
  tasks: (tableId: number) => ["tasks", tableId] as const,
  usage: ["usage"] as const,
  alerts: ["alerts"] as const,
  usageSettings: ["usageSettings"] as const,
  usageBridge: ["usageBridge"] as const,
  notify: ["notify"] as const,
  power: ["power"] as const,
  health: ["health"] as const,
  routingStats: ["routingStats"] as const,
  runEvents: (runId: number) => ["runEvents", runId] as const,
  runs: (taskId: number) => ["runs", taskId] as const,
  changes: (taskId: number) => ["changes", taskId] as const,
  checks: (taskId: number) => ["checks", taskId] as const,
  computer: ["computer"] as const,
  notes: (tableId: number) => ["notes", tableId] as const,
  chat: (tableId: number) => ["chat", tableId] as const,
};

export function useTableEvents(tableId: number): LiveStatus {
  const qc = useQueryClient();
  const [status, setStatus] = useState<LiveStatus>("connecting");

  useEffect(() => {
    const refetchAll = () => {
      void qc.invalidateQueries({ queryKey: keys.tasks(tableId) });
      void qc.invalidateQueries({ queryKey: keys.table(tableId) });
      void qc.invalidateQueries({ queryKey: keys.usage });
      void qc.invalidateQueries({ queryKey: keys.alerts });
      void qc.invalidateQueries({ queryKey: keys.chat(tableId) });
      // A run may have ended while we were away; its last lines come with the refetch.
      void qc.invalidateQueries({ queryKey: ["runEvents"] });
      void qc.invalidateQueries({ queryKey: ["runs"] });
      void qc.invalidateQueries({ queryKey: ["checks"] });
      void qc.invalidateQueries({ queryKey: ["changes"] });
      void qc.invalidateQueries({ queryKey: keys.notes(tableId) });
      void qc.invalidateQueries({ queryKey: keys.power });
      void qc.invalidateQueries({ queryKey: keys.tables });
    };
    const onChange = (data: string) => {
      let event: ServerEvent;
      try {
        event = JSON.parse(data) as ServerEvent;
      } catch {
        return;
      }
      if (event.type === "tasks") {
        void qc.invalidateQueries({ queryKey: keys.tasks(event.tableId) });
        // A run starting counts toward runs today, and run statuses change with task moves.
        void qc.invalidateQueries({ queryKey: keys.usage });
        void qc.invalidateQueries({ queryKey: ["runs"] });
        void qc.invalidateQueries({ queryKey: ["checks"] });
        void qc.invalidateQueries({ queryKey: ["changes"] });
        void qc.invalidateQueries({ queryKey: keys.power });
      } else if (event.type === "run") {
        void qc.invalidateQueries({ queryKey: keys.runEvents(event.runId) });
        void qc.invalidateQueries({ queryKey: keys.runs(event.taskId) });
        void qc.invalidateQueries({ queryKey: keys.checks(event.taskId) });
      } else if (event.type === "notes") {
        void qc.invalidateQueries({ queryKey: keys.notes(event.tableId) });
      } else if (event.type === "chat") {
        void qc.invalidateQueries({ queryKey: keys.chat(event.tableId) });
      } else if (event.type === "usage") {
        void qc.invalidateQueries({ queryKey: keys.usage });
        void qc.invalidateQueries({ queryKey: keys.usageSettings });
      } else if (event.type === "alerts") {
        void qc.invalidateQueries({ queryKey: keys.alerts });
      } else if (event.type === "table") {
        void qc.invalidateQueries({ queryKey: keys.table(event.tableId) });
        void qc.invalidateQueries({ queryKey: keys.tables });
      }
    };
    const live = keepLive({
      // The session cookie rides along; EventSource can't send headers.
      open: () => new EventSource(`/api/events?tableId=${tableId}`),
      ask: () => api.health().then(() => "ok" as const, (err: unknown) => (err instanceof ApiError && err.status === 401 ? "signed-out" : "gone")),
      refetchAll,
      onChange,
      onStatus: setStatus,
      visible: () => document.visibilityState === "visible",
    });

    // Coming back to the tab (say, from merging on GitHub): ask GitHub about the PRs in
    // Review right away. A merge moves its task to Done and the "tasks" event updates the page.
    let lastAsk = 0;
    const askGitHub = () => {
      if (Date.now() - lastAsk < 10_000) return;
      lastAsk = Date.now();
      void api.refreshPrs().catch(() => undefined);
    };
    const back = () => {
      if (document.visibilityState !== "visible") return;
      live.wake();
      askGitHub();
    };
    window.addEventListener("focus", back);
    document.addEventListener("visibilitychange", back);
    // Two windows side by side: a press says which one you use.
    window.addEventListener("pointerdown", live.wake);
    return () => {
      live.stop();
      window.removeEventListener("focus", back);
      document.removeEventListener("visibilitychange", back);
      window.removeEventListener("pointerdown", live.wake);
    };
  }, [tableId, qc]);

  return status;
}
