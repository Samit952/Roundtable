import { useEffect, useRef } from "react";
import { Check, X } from "lucide-react";
import { useDerived } from "../state/store";
import { cx } from "../lib/meta";
import type { DrawerTab } from "./Middle";
import { IconButton, SeatBadge, StateBadge } from "./ui";

const tabs: { id: DrawerTab; label: string }[] = [
  { id: "overview", label: "Overview" },
  { id: "log", label: "Log" },
  { id: "changes", label: "Changes" },
  { id: "checks", label: "Checks" },
];

export function TaskDrawer({ tab, onTab, onClose }: { tab: DrawerTab | null; onTab: (t: DrawerTab) => void; onClose: () => void }) {
  const { selectedTask: t } = useDerived();
  const panel = useRef<HTMLDivElement>(null);
  const opener = useRef<Element | null>(null);

  useEffect(() => {
    if (!tab) return;
    opener.current = opener.current ?? document.activeElement;
    panel.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [tab, onClose]);

  useEffect(() => {
    if (!tab && opener.current instanceof HTMLElement) {
      opener.current.focus();
      opener.current = null;
    }
  }, [tab]);

  if (!tab || !t) return null;

  return (
    <>
      <div className="fixed inset-0 z-40 bg-black/25" onClick={onClose} aria-hidden />
      <div
        ref={panel}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={`Task ${t.id} details`}
        className="anim-slide-in fixed inset-y-0 right-0 z-50 flex w-full max-w-[460px] flex-col border-l border-line bg-surface shadow-[var(--shadow)] outline-none"
      >
        <div className="flex items-start gap-3 border-b border-line p-4">
          <div className="flex-1">
            <div className="flex items-center gap-3 text-xs text-ink-3">
              <span className="tabular">Task {t.id}</span>
              <StateBadge state={t.state} />
            </div>
            <h2 className="mt-1 text-lg font-semibold">{t.title}</h2>
            <div className="mt-1.5">
              <SeatBadge seat={t.seat} />
            </div>
          </div>
          <IconButton label="Close details" onClick={onClose}>
            <X size={18} />
          </IconButton>
        </div>

        <div role="tablist" aria-label="Task details" className="flex gap-1 border-b border-line px-3">
          {tabs.map((x) => (
            <button
              key={x.id}
              role="tab"
              aria-selected={tab === x.id}
              onClick={() => onTab(x.id)}
              onKeyDown={(e) => {
                const i = tabs.findIndex((y) => y.id === tab);
                if (e.key === "ArrowRight") onTab(tabs[(i + 1) % tabs.length].id);
                if (e.key === "ArrowLeft") onTab(tabs[(i + tabs.length - 1) % tabs.length].id);
              }}
              tabIndex={tab === x.id ? 0 : -1}
              className={cx("relative h-10 px-2.5 text-sm font-medium transition-colors", tab === x.id ? "text-ink" : "text-ink-3 hover:text-ink-2")}
            >
              {x.label}
              {tab === x.id && <span className="absolute inset-x-2 bottom-0 h-0.5 rounded-full bg-ink" aria-hidden />}
            </button>
          ))}
        </div>

        <div className="scroll-quiet flex-1 overflow-y-auto p-4" role="tabpanel">
          {tab === "overview" && (
            <div className="space-y-5 text-sm">
              <div>
                <h3 className="mb-1 font-semibold">Details</h3>
                <p className="text-ink-2">{t.details || "Just one line so far. The Chair can fill in the rest."}</p>
              </div>
              <div>
                <h3 className="mb-1.5 font-semibold">Done when</h3>
                {t.acceptance.length ? (
                  <ul className="space-y-1.5">
                    {t.acceptance.map((a) => (
                      <li key={a} className="flex gap-2 text-ink-2">
                        <Check size={15} className={cx("mt-0.5 shrink-0", ["review", "done"].includes(t.state) ? "text-good" : "text-ink-3")} aria-hidden />
                        {a}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-ink-3">Not written yet.</p>
                )}
              </div>
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-ink-2">
                <dt className="text-ink-3">Checker</dt>
                <dd>{t.checker === "chair" ? "The Chair (Sonnet)" : "You"}</dd>
                <dt className="text-ink-3">Rounds</dt>
                <dd className="tabular">
                  {t.round} of {t.maxRounds}
                </dd>
                {t.branch && (
                  <>
                    <dt className="text-ink-3">Branch</dt>
                    <dd className="font-mono text-xs leading-5 break-all">{t.branch}</dd>
                  </>
                )}
                {t.issue && (
                  <>
                    <dt className="text-ink-3">GitHub issue</dt>
                    <dd>
                      #{t.issue.number} {t.issue.imported ? "(imported)" : "(synced)"}
                    </dd>
                  </>
                )}
                <dt className="text-ink-3">Updated</dt>
                <dd>{t.updated}</dd>
              </dl>
            </div>
          )}

          {tab === "log" && (
            <div className="space-y-1 font-mono text-xs">
              {t.log.length === 0 && <p className="font-sans text-sm text-ink-3">No runs yet.</p>}
              {t.log.map((l, i) => (
                <div key={i} className="flex gap-3">
                  <span className="tabular shrink-0 text-ink-3">{l.t}</span>
                  <span className={cx(l.kind === "error" ? "text-danger" : l.kind === "warn" ? "text-attention" : l.kind === "seat" ? "text-ink" : "text-ink-2")}>{l.text}</span>
                </div>
              ))}
            </div>
          )}

          {tab === "changes" && (
            <div className="text-sm">
              {t.diff?.length ? (
                <>
                  <p className="mb-3 text-ink-2">
                    {t.diff.length} files on <span className="font-mono text-xs">{t.branch}</span>, against <span className="font-mono text-xs">origin/main</span>
                  </p>
                  <ul className="divide-y divide-line rounded-md border border-line">
                    {t.diff.map((d) => (
                      <li key={d.file} className="flex items-center gap-3 px-3 py-2">
                        <span className="flex-1 truncate font-mono text-xs">{d.file}</span>
                        <span className="tabular text-xs text-good">+{d.add}</span>
                        <span className="tabular text-xs text-danger">−{d.del}</span>
                        <DiffBar add={d.add} del={d.del} />
                      </li>
                    ))}
                  </ul>
                </>
              ) : (
                <p className="text-ink-3">No code changes yet.</p>
              )}
            </div>
          )}

          {tab === "checks" && (
            <div className="space-y-3 text-sm">
              {t.checks.length === 0 && <p className="text-ink-3">No checks yet. The check runs after each round.</p>}
              {[...t.checks].reverse().map((c) => (
                <div key={c.round} className="rounded-md border border-line p-3">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold">Round {c.round}</span>
                    <span className={cx("text-xs font-medium", c.chair?.pass ? "text-good" : "text-attention")}>{c.chair?.pass ? "Passed" : "Not a pass"}</span>
                  </div>
                  <p className="mt-1.5 text-ink-2">
                    <span className={c.command.ok ? "text-good" : "text-danger"}>{c.command.ok ? "Command passed." : "Command failed."}</span> {c.command.summary}
                  </p>
                  {c.chair && c.chair.problems.length > 0 && (
                    <ul className="mt-1.5 list-disc space-y-0.5 pl-5 text-ink-2 marker:text-ink-3">
                      {c.chair.problems.map((p) => (
                        <li key={p}>{p}</li>
                      ))}
                    </ul>
                  )}
                  {c.chair?.feedback && <p className="mt-1.5 text-ink-3">Feedback sent: {c.chair.feedback}</p>}
                  <p className="mt-1.5 text-xs text-ink-3">{c.at}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </>
  );
}

function DiffBar({ add, del }: { add: number; del: number }) {
  const total = add + del || 1;
  const blocks = 5;
  const a = Math.round((add / total) * blocks);
  return (
    <span className="flex gap-px" aria-hidden>
      {Array.from({ length: blocks }, (_, i) => (
        <span key={i} className={cx("size-2 rounded-[2px]", i < a ? "bg-good" : "bg-danger")} />
      ))}
    </span>
  );
}
