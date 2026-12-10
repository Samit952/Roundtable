// Live updates: one EventSource per open table. Each event just tells the page
// what to refetch, so a missed event can never leave stale data behind.
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import type { ServerEvent } from "../../shared/types.ts";

export type LiveStatus = "connecting" | "live" | "reconnecting";

export const keys = {
  tables: ["tables"] as const,
  table: (id: number) => ["table", id] as const,
  tasks: (tableId: number) => ["tasks", tableId] as const,
  usage: ["usage"] as const,
  runEvents: (runId: number) => ["runEvents", runId] as const,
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
      // A run may have ended while we were away; its last lines come with the refetch.
      void qc.invalidateQueries({ queryKey: ["runEvents"] });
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
        // A run starting counts toward runs today.
        void qc.invalidateQueries({ queryKey: keys.usage });
      } else if (event.type === "run") {
        void qc.invalidateQueries({ queryKey: keys.runEvents(event.runId) });
      } else {
        void qc.invalidateQueries({ queryKey: keys.table(event.tableId) });
        void qc.invalidateQueries({ queryKey: keys.tables });
      }
    });
    // The browser retries on its own; we only report it.
    source.onerror = () => setStatus("reconnecting");
    return () => source.close();
  }, [tableId, qc]);

  return status;
}
