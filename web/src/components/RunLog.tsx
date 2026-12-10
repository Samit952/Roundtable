// The live log of one run. Events arrive as "run" notices over SSE; each notice
// fetches only the events after the last one we have.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import type { RunEvent } from "../../../shared/types.ts";
import { api } from "../api.ts";
import { keys } from "../useTableEvents.ts";

/** The server sends at most this many events per request. */
const PAGE = 1000;

export function useRunLog(runId: number | null) {
  const qc = useQueryClient();
  return useQuery({
    queryKey: keys.runEvents(runId ?? 0),
    enabled: runId !== null,
    queryFn: async (): Promise<RunEvent[]> => {
      if (runId === null) return [];
      // Only what's new since the last fetch; pages until the whole saved log is here.
      let all = qc.getQueryData<RunEvent[]>(keys.runEvents(runId)) ?? [];
      for (;;) {
        const more = await api.runEvents(runId, all.at(-1)?.id ?? 0);
        if (more.length === 0) break;
        all = [...all, ...more];
        if (more.length < PAGE) break;
      }
      return all;
    },
  });
}

function seconds(ms: number | null): string {
  return ms === null ? "" : ms < 60_000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms / 60_000)} min`;
}

function Line({ e }: { e: RunEvent }) {
  switch (e.kind) {
    case "session":
      return <li className="runlog__line runlog__line--quiet">Session started{e.model ? ` on ${e.model}` : ""}.</li>;
    case "text":
      return <li className="runlog__line runlog__line--said">{e.text}</li>;
    case "tool":
      return (
        <li className="runlog__line runlog__line--tool">
          <span className="runlog__tool">{e.name}</span> {e.summary}
        </li>
      );
    case "tool_result":
      return e.text ? (
        <li className="runlog__line runlog__line--output" data-error={e.isError ? "true" : undefined}>
          {e.text}
        </li>
      ) : null;
    case "result":
      return (
        <li className="runlog__line" data-tone={e.ok ? "ok" : "bad"}>
          {e.ok ? "Claude Code finished" : `Claude Code ended with an error (${e.subtype})`}
          {e.turns !== null ? ` after ${e.turns} ${e.turns === 1 ? "turn" : "turns"}` : ""}
          {e.durationMs !== null ? `, ${seconds(e.durationMs)}` : ""}.
        </li>
      );
    case "note":
      return (
        <li className="runlog__note">
          <span className="runlog__note-head">For the team</span>
          {e.text}
        </li>
      );
    case "status":
      return <li className="runlog__line runlog__line--status">{e.text}</li>;
    case "error":
      return (
        <li className="runlog__line" data-tone="bad">
          {e.text}
        </li>
      );
    case "stderr":
    case "raw":
      return <li className="runlog__line runlog__line--output">{e.text}</li>;
    case "rate_limit":
      return null;
  }
}

/** Follows the bottom while new lines arrive, unless the reader scrolled up. */
export function RunLog({ runId, running, label }: { runId: number; running: boolean; label: string }) {
  const log = useRunLog(runId);
  const box = useRef<HTMLOListElement>(null);
  const stick = useRef(true);
  const count = log.data?.length ?? 0;

  useEffect(() => {
    const el = box.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [count]);

  if (log.error) {
    return (
      <p className="inline-error" role="alert">
        {log.error instanceof Error ? log.error.message : "Couldn't load the log"}
      </p>
    );
  }
  if (!log.data) return <p className="drawer__empty">Loading the log.</p>;

  return (
    <ol
      ref={box}
      className="runlog"
      aria-label={label}
      tabIndex={0}
      onScroll={(ev) => {
        const el = ev.currentTarget;
        stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
      }}
    >
      {log.data.map((e) => (
        <Line key={e.id} e={e} />
      ))}
      {running && <li className="runlog__line runlog__line--status">Working…</li>}
    </ol>
  );
}
