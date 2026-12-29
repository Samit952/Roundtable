// Live updates: one EventSource per open table. Each event just tells the page
// what to refetch, so a missed event can never leave stale data behind.
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import type { ServerEvent } from "../../shared/types.ts";
import { api } from "./api.ts";

export type LiveStatus = "connecting" | "live" | "reconnecting";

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
  checks: (taskId: number) => ["checks", taskId] as const,
  computer: ["computer"] as const,
  notes: (tableId: number) => ["notes", tableId] as const,
  chat: (tableId: number) => ["chat", tableId] as const,
};

export function useTableEvents(tableId: number): LiveStatus {
  const qc = useQueryClient();
  const [status, setStatus] = useState<LiveStatus>("connecting");

  useEffect(() => {
    // The session cookie rides along; EventSource can't send headers.
    const source = new EventSource(`/api/events?tableId=${tableId}`);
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
      void qc.invalidateQueries({ queryKey: keys.notes(tableId) });
    };
    // "ready" arrives on every (re)connect: refetch, since events sent while we were away are gone.
    source.addEventListener("ready", () => {
      setStatus("live");
      refetchAll();
    });
    source.addEventListener("change", (e) => {
      let event: ServerEvent;
      try {
        event = JSON.parse((e as MessageEvent<string>).data) as ServerEvent;
      } catch {
        return;
      }
      if (event.type === "tasks") {
        void qc.invalidateQueries({ queryKey: keys.tasks(event.tableId) });
        // A run starting counts toward runs today, and run statuses change with task moves.
        void qc.invalidateQueries({ queryKey: keys.usage });
        void qc.invalidateQueries({ queryKey: ["runs"] });
        void qc.invalidateQueries({ queryKey: ["checks"] });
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
    });
    // The browser retries on its own; we only report it.
    source.onerror = () => setStatus("reconnecting");

    // Coming back to the tab (say, from merging on GitHub): ask GitHub about the PRs in
    // Review right away. A merge moves its task to Done and the "tasks" event updates the page.
    let lastAsk = 0;
    const askGitHub = () => {
      if (document.visibilityState !== "visible" || Date.now() - lastAsk < 10_000) return;
      lastAsk = Date.now();
      void api.refreshPrs().catch(() => undefined);
    };
    window.addEventListener("focus", askGitHub);
    document.addEventListener("visibilitychange", askGitHub);
    return () => {
      source.close();
      window.removeEventListener("focus", askGitHub);
      document.removeEventListener("visibilitychange", askGitHub);
    };
  }, [tableId, qc]);

  return status;
}
