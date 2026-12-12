import { useEffect, useRef, useState } from "react";
import { ChevronDown, GitBranch, Keyboard, Moon, Settings2, Sun } from "lucide-react";
import { useDerived, useStore } from "../state/store";
import { cx } from "../lib/meta";
import { IconButton } from "./ui";

export function Logo() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden>
      <circle cx="12" cy="12" r="7.5" fill="none" stroke="currentColor" strokeWidth="1.8" />
      {[0, 72, 144, 216, 288].map((deg, i) => {
        const r = (deg - 90) * (Math.PI / 180);
        const colors = ["var(--seat-claude)", "var(--seat-agy)", "var(--seat-agy-app)", "var(--seat-gemini-app)", "var(--seat-chatgpt)"];
        return <circle key={deg} cx={12 + Math.cos(r) * 10.2} cy={12 + Math.sin(r) * 10.2} r="1.7" fill={colors[i]} />;
      })}
    </svg>
  );
}

export function TopBar({ dark, onTheme, onSettings, onHelp }: { dark: boolean; onTheme: () => void; onSettings: () => void; onHelp: () => void }) {
  const { state, actions } = useStore();
  const { table, otherTables } = state;
  const { openPrs } = useDerived();
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !menuRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);

  return (
    <header className="flex h-14 shrink-0 items-center gap-3 border-b border-line px-3 sm:px-4">
      <div className="flex items-center gap-2 text-ink">
        <Logo />
        <span className="hidden text-base font-semibold tracking-[-0.01em] sm:inline">Roundtable</span>
      </div>

      <span aria-hidden className="hidden h-5 w-px bg-line sm:block" />

      <div ref={menuRef} className="relative">
        <button
          type="button"
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
          className="inline-flex h-9 items-center gap-1.5 rounded-md px-2 text-sm hover:bg-raised"
        >
          <span className="text-ink-3">Table</span>
          <span className="font-medium">{table.name}</span>
          <ChevronDown size={14} className="text-ink-3" />
        </button>
        {open && (
          <div role="menu" className="anim-fade-up absolute top-11 left-0 z-50 w-60 rounded-md border border-line bg-raised p-1 shadow-[var(--shadow)]">
            {otherTables.map((name) => (
              <button
                key={name}
                role="menuitemradio"
                aria-checked={name === table.name}
                className={cx("flex w-full items-center justify-between rounded px-2.5 py-2 text-left text-sm hover:bg-sunken", name === table.name && "font-medium")}
                onClick={() => {
                  setOpen(false);
                  if (name !== table.name) actions.toast("The prototype has one table. The real app switches here.");
                }}
              >
                {name}
                {name === table.name && <span className="text-xs text-ink-3">open</span>}
              </button>
            ))}
            <div className="my-1 h-px bg-line" />
            <button role="menuitem" className="w-full rounded px-2.5 py-2 text-left text-sm text-ink-2 hover:bg-sunken" onClick={() => { setOpen(false); actions.toast("Connecting a table happens on the Welcome page in the real app."); }}>
              Connect another table…
            </button>
          </div>
        )}
      </div>

      <div className="hidden items-center gap-1.5 text-sm text-ink-2 md:flex">
        <GitBranch size={14} className="text-ink-3" aria-hidden />
        <span className="font-mono text-xs">{table.branch}</span>
        <span className="text-ink-3">·</span>
        <span className="tabular">{openPrs} PRs open</span>
      </div>

      <div className="ml-auto flex items-center gap-0.5">
        <span className="mr-2 hidden items-center gap-1.5 text-xs text-ink-2 sm:inline-flex" title="Connected to the Roundtable server (fake)">
          <span className="anim-pulse size-1.5 rounded-full bg-good" aria-hidden />
          live
        </span>
        <IconButton label="Keyboard shortcuts (?)" onClick={onHelp} className="hidden sm:inline-grid">
          <Keyboard size={18} />
        </IconButton>
        <IconButton label={dark ? "Switch to light theme" : "Switch to dark theme"} onClick={onTheme}>
          {dark ? <Sun size={18} /> : <Moon size={18} />}
        </IconButton>
        <IconButton label="Settings" onClick={onSettings}>
          <Settings2 size={18} />
        </IconButton>
      </div>
    </header>
  );
}
