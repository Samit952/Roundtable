// The table screen's top bar: table menu, branch,
// open pull requests, live status, shortcuts, theme and settings.
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, GitBranch, Keyboard, Settings } from "lucide-react";
import { api } from "../api.ts";
import type { TableInfo, TaskInfo } from "../../../shared/types.ts";
import { prIsOpen } from "../lib/finished.ts";
import { focusNext, moveIn } from "../lib/focus.ts";
import { cx } from "../lib/meta.ts";
import { tableLabel } from "../lib/tableNames.ts";
import { navigate, tableUrl } from "../router.ts";
import type { LiveStatus } from "../lib/live.ts";
import { keys } from "../useTableEvents.ts";
import { ThemeButton, Wordmark } from "./Shell.tsx";
import { IconButton } from "./ui.tsx";

const LIVE_TEXT: Record<LiveStatus, string> = { connecting: "connecting", live: "live", reconnecting: "reconnecting", "signed-out": "signed out" };

type Props = {
  table: TableInfo | undefined;
  tables: TableInfo[] | undefined;
  tasks: TaskInfo[] | undefined;
  live: LiveStatus;
  onSettings: () => void;
  onHelp: () => void;
};

export function TopBar({ table, tables, tasks, live, onSettings, onHelp }: Props) {
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const openPrs = (tasks ?? []).filter(prIsOpen).length;
  const health = useQuery({ queryKey: keys.health, queryFn: api.health, staleTime: Infinity });

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent && e.key === "Escape" && menuRef.current?.contains(document.activeElement)) focusNext("#table-menu");
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !menuRef.current?.contains(e.target as Node)) setOpen(false);
    };
    (menuRef.current?.querySelector<HTMLElement>("[role=menuitemradio][aria-checked=true]") ?? menuRef.current?.querySelector<HTMLElement>("[role=menu] button"))?.focus();
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);

  const onMenuKey = (e: ReactKeyboardEvent<HTMLElement>) => {
    if (e.key === "Tab") return setOpen(false);
    const entries = [...e.currentTarget.querySelectorAll<HTMLElement>("button")];
    const to = moveIn(e.key, entries.indexOf(document.activeElement as HTMLElement), entries.length, true);
    if (to === null) return;
    e.preventDefault();
    entries[to]?.focus();
  };

  return (
    <header className="flex h-14 shrink-0 items-center gap-3 border-b border-line px-3 sm:px-4">
      <Wordmark compact />
      {health.data?.demo && (
        <span
          className="rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap"
          style={{ color: "var(--attention)", background: "color-mix(in oklab, var(--attention) 13%, transparent)" }}
          title="Demo mode: made-up tasks, fake seats and a fake Chair. Nothing real runs, and it starts fresh next time."
        >
          Demo
        </span>
      )}
      <span aria-hidden="true" className="hidden h-5 w-px bg-line sm:block" />

      <div ref={menuRef} className="relative min-w-0">
        <button
          type="button"
          id="table-menu"
          aria-haspopup="menu"
          aria-expanded={open}
          disabled={!table}
          onClick={() => setOpen((o) => !o)}
          className="inline-flex h-9 max-w-full items-center gap-1.5 rounded-md px-2 text-sm hover:bg-raised"
        >
          <span className="text-ink-3">Table</span>
          <span className="max-w-[14rem] truncate font-medium" title={table?.path}>
            {table ? tableLabel(table, tables ?? []) : "Loading"}
          </span>
          <ChevronDown size={14} className="shrink-0 text-ink-3" aria-hidden="true" />
        </button>
        {open && table && (
          <div role="menu" aria-labelledby="table-menu" onKeyDown={onMenuKey} className="anim-fade-up scroll-quiet absolute top-11 left-0 z-50 max-h-[calc(100dvh-64px)] w-64 overflow-y-auto rounded-md border border-line bg-raised p-1 shadow-[var(--shadow)]">
            {(tables ?? [table]).map((t) => (
              <button
                key={t.id}
                type="button"
                role="menuitemradio"
                tabIndex={-1}
                aria-checked={t.id === table.id}
                className={cx("flex w-full items-center justify-between gap-2 rounded px-2.5 py-2 text-left text-sm hover:bg-sunken", t.id === table.id && "font-medium")}
                onClick={() => {
                  setOpen(false);
                  focusNext("#table-menu");
                  if (t.id !== table.id) navigate(tableUrl(t.id));
                }}
              >
                <span dir="auto" className="truncate" title={t.path}>
                  {tableLabel(t, tables ?? [])}
                </span>
                {t.id === table.id && <span className="text-xs text-ink-3">open</span>}
              </button>
            ))}
            {!health.data?.demo && (
              <>
                <div className="my-1 h-px bg-line" />
                <button
                  type="button"
                  role="menuitem"
                  tabIndex={-1}
                  className="w-full rounded px-2.5 py-2 text-left text-sm text-ink-2 hover:bg-sunken"
                  onClick={() => {
                    setOpen(false);
                    navigate("/");
                  }}
                >
                  Connect another table…
                </button>
              </>
            )}
          </div>
        )}
      </div>

      {table && (
        <div className="hidden min-w-0 items-center gap-1.5 text-sm text-ink-2 md:flex">
          <GitBranch size={14} className="shrink-0 text-ink-3" aria-hidden="true" />
          <span className="font-mono text-xs">{table.baseBranch}</span>
          <span className="text-ink-3" aria-hidden="true">
            ·
          </span>
          <span className="tabular truncate">{table.githubRepo ? `${openPrs} ${openPrs === 1 ? "PR" : "PRs"} open` : "Local only"}</span>
        </div>
      )}

      <div className="ml-auto flex shrink-0 items-center gap-0.5">
        <span className="mr-2 hidden items-center gap-1.5 text-xs text-ink-2 sm:inline-flex" role="status" title="Connection to the Roundtable server">
          <span className={cx("size-1.5 rounded-full", live === "live" ? "anim-pulse bg-good" : "bg-attention")} aria-hidden="true" />
          {LIVE_TEXT[live]}
        </span>
        <span className="hidden sm:contents">
          <IconButton label="Keyboard shortcuts (?)" onClick={onHelp}>
            <Keyboard size={18} />
          </IconButton>
        </span>
        <ThemeButton />
        <IconButton label="Table settings" onClick={onSettings} disabled={!table} data-tour="settings">
          <Settings size={18} />
        </IconButton>
      </div>
    </header>
  );
}
