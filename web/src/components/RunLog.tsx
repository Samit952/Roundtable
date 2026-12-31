// The live log of one run. Events arrive as "run" notices over SSE; each notice
// fetches only the events after the last one we have.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { memo, useEffect, useRef, useState, type ReactNode } from "react";
import type { RunEvent } from "../../../shared/types.ts";
import { api } from "../api.ts";
import { clock, cx } from "../lib/meta.ts";
import { keys } from "../useTableEvents.ts";

/** The server sends at most this many events per request. */
const PAGE = 1000;

/** A long log starts with this many of its last lines; the rest is drawn when asked for. */
const LAST_LINES = 500;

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

/** One log line: the time, then what happened, coloured by kind. */
function Row({ e, tone = "text-ink-2", children }: { e: RunEvent; tone?: string; children: ReactNode }) {
  return (
    <li className="anim-fade-up flex gap-3 py-0.5">
      <span className="tabular shrink-0 text-ink-3">{clock(e.ts)}</span>
      <span dir="auto" className={cx("min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]", tone)}>{children}</span>
    </li>
  );
}

const Line = memo(function Line({ e }: { e: RunEvent }) {
  switch (e.kind) {
    case "session":
      return <Row e={e} tone="text-ink-3">Session started{e.model ? ` on ${e.model}` : ""}.</Row>;
    case "text":
      return <Row e={e} tone="text-ink">{e.text}</Row>;
    case "tool":
      return (
        <Row e={e}>
          {e.name} {e.summary}
        </Row>
      );
    case "tool_result":
      return e.text ? (
        <Row e={e} tone={e.isError ? "text-danger" : "text-ink-3"}>
          {e.text}
        </Row>
      ) : null;
    case "result":
      return (
        <Row e={e} tone={e.ok ? "text-good" : "text-danger"}>
          {e.ok ? "Finished" : `Ended with an error${e.subtype === "success" ? "" : ` (${e.subtype})`}`}
          {e.turns !== null ? ` after ${e.turns} ${e.turns === 1 ? "turn" : "turns"}` : ""}
          {e.durationMs !== null ? `, ${seconds(e.durationMs)}` : ""}.
        </Row>
      );
    case "note":
      return (
        <Row e={e} tone="text-[var(--seat-chair-text)]">
          For the team: <bdi>{e.text}</bdi>
        </Row>
      );
    case "status":
      return <Row e={e} tone="text-ink-3">{e.text}</Row>;
    case "error":
      return <Row e={e} tone="text-danger">{e.text}</Row>;
    case "stderr":
      return <Row e={e} tone="text-attention">{e.text}</Row>;
    case "raw":
      return <Row e={e} tone="text-ink-3">{e.text}</Row>;
    case "rate_limit":
      return null;
  }
});

/** Follows the bottom while new lines arrive, unless the reader scrolled up. */
export function RunLog({ runId, running, label, className }: { runId: number; running: boolean; label: string; className?: string }) {
  const log = useRunLog(runId);
  const box = useRef<HTMLOListElement>(null);
  const stick = useRef(true);
  const events = logLines(log.data);
  const count = events.length;
  // Where the shown part starts: it moves along with the end, but holds still for a reader further up.
  const [from, setFrom] = useState<number | null>(null);
  const start = from ?? Math.max(0, count - LAST_LINES);

  useEffect(() => {
    const el = box.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [count]);

  const problem = log.error && (
    <p className="px-3 py-2 text-sm text-danger" role="alert">
      {log.error instanceof Error ? log.error.message : "Couldn't load the log"}
    </p>
  );
  if (problem && !log.data) return problem;
  if (!log.data) return <p className="px-3 py-2 text-sm text-ink-3">Loading the log.</p>;

  return (
    <>
      <ol
        ref={box}
        className={cx("scroll-quiet m-0 list-none overflow-y-auto px-3 py-2 font-mono text-xs", className ?? "max-h-96")}
        aria-label={label}
        aria-live="polite"
        tabIndex={0}
        onScroll={(ev) => {
          const el = ev.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
          setFrom(stick.current ? null : start);
        }}
      >
        {count === 0 && !running && <li className="py-2 font-sans text-sm text-ink-3">Nothing in this log yet.</li>}
        {start > 0 && (
          <li className="py-1 font-sans">
            <button
              type="button"
              className="rounded text-xs text-ink-2 underline underline-offset-2 hover:text-ink"
              onClick={() => {
                setFrom(0);
                box.current?.focus();
              }}
            >
              {start === 1 ? "Show the line before" : `Show the ${start} lines before`}
            </button>
          </li>
        )}
        {events.slice(start).map((e) => (
          <Line key={e.id} e={e} />
        ))}
        {running && <li className="anim-pulse py-0.5 text-ink-3">Working…</li>}
      </ol>
      {problem}
    </>
  );
}

/** The events that show as a line. */
function logLines(events: RunEvent[] | undefined): RunEvent[] {
  return (events ?? []).filter((e) => e.kind !== "rate_limit" && !(e.kind === "tool_result" && !e.text));
}

/** How many lines the log has (for "6 lines" in the live log's header). */
export function countLines(events: RunEvent[] | undefined): number {
  return logLines(events).length;
}
