import { useCallback, useEffect, useRef, useState } from "react";
import { Gauge, ListTodo, Workflow as WorkflowIcon } from "lucide-react";
import { StoreProvider, useStore } from "./state/store";
import { isTyping, useMediaQuery } from "./lib/hooks";
import { cx } from "./lib/meta";
import { TopBar } from "./components/TopBar";
import { TaskList } from "./components/TaskList";
import { Middle, type DrawerTab } from "./components/Middle";
import { RightPanel } from "./components/RightPanel";
import { TaskDrawer } from "./components/TaskDrawer";
import { HelpDialog, NewTaskDialog, SettingsDialog, Toasts } from "./components/Dialogs";

type MobileTab = "tasks" | "workflow" | "usage";

function Shell() {
  const { state } = useStore();
  const wide = useMediaQuery("(min-width: 1024px)");
  const narrow = useMediaQuery("(max-width: 640px)");
  const [dark, setDark] = useState(() => document.documentElement.classList.contains("dark"));
  const [tab, setTab] = useState<MobileTab>("workflow");
  const [drawer, setDrawer] = useState<DrawerTab | null>(null);
  const [newOpen, setNewOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const chatRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle("dark", dark);
    root.classList.toggle("light", !dark);
    try {
      localStorage.setItem("rt-theme", dark ? "dark" : "light");
    } catch {
      /* storage may be blocked; the theme still works for this visit */
    }
  }, [dark]);

  const anyDialog = newOpen || helpOpen || settingsOpen || drawer !== null;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e) || e.metaKey || e.ctrlKey || e.altKey || anyDialog) return;
      if (e.key === "n" || e.key === "N") {
        e.preventDefault();
        setNewOpen(true);
      } else if (e.key === "/") {
        e.preventDefault();
        setTab("workflow");
        requestAnimationFrame(() => chatRef.current?.focus());
      } else if (e.key === "?") {
        e.preventDefault();
        setHelpOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [anyDialog]);

  const closeDrawer = useCallback(() => setDrawer(null), []);
  const needsYou = state.tasks.filter((t) => t.state === "needs_you" || t.state === "waiting_for_limit" && !t.limitChoice).length;

  const tasks = <TaskList onNew={() => setNewOpen(true)} onSelected={() => !wide && setTab("workflow")} />;
  const middle = <Middle vertical={narrow} onOpenDrawer={setDrawer} chatRef={chatRef} />;
  const right = <RightPanel />;

  return (
    <div className="flex h-full flex-col">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[70] focus:rounded focus:bg-raised focus:px-3 focus:py-2">
        Skip to the workflow
      </a>
      <TopBar dark={dark} onTheme={() => setDark((d) => !d)} onSettings={() => setSettingsOpen(true)} onHelp={() => setHelpOpen(true)} />

      {wide ? (
        <div className="grid min-h-0 flex-1 grid-cols-[290px_minmax(0,1fr)_310px] xl:grid-cols-[320px_minmax(0,1fr)_340px]">
          <div className="min-h-0 border-r border-line">{tasks}</div>
          <main id="main" className="min-h-0">
            {middle}
          </main>
          <div className="min-h-0 border-l border-line">{right}</div>
        </div>
      ) : (
        <>
          <main id="main" className="min-h-0 flex-1">
            <div className={cx("h-full", tab !== "tasks" && "hidden")}>{tasks}</div>
            <div className={cx("h-full", tab !== "workflow" && "hidden")}>{middle}</div>
            <div className={cx("h-full", tab !== "usage" && "hidden")}>{right}</div>
          </main>
          <nav aria-label="Sections" className="grid shrink-0 grid-cols-3 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)]">
            {(
              [
                ["tasks", "Tasks", ListTodo, needsYou],
                ["workflow", "Workflow", WorkflowIcon, 0],
                ["usage", "Usage", Gauge, state.alerts.length],
              ] as const
            ).map(([id, label, Icon, count]) => (
              <button
                key={id}
                type="button"
                aria-current={tab === id ? "page" : undefined}
                onClick={() => setTab(id)}
                className={cx("relative flex h-14 flex-col items-center justify-center gap-0.5 text-xs font-medium transition-colors", tab === id ? "text-ink" : "text-ink-3")}
              >
                <span className="relative">
                  <Icon size={20} aria-hidden />
                  {count > 0 && (
                    <span className="tabular absolute -top-1.5 -right-3 grid h-4 min-w-4 place-items-center rounded-full bg-attention px-1 text-xs leading-none font-semibold text-[#1a1408]">
                      {count}
                    </span>
                  )}
                </span>
                {label}
                {tab === id && <span className="absolute top-0 h-0.5 w-10 rounded-full bg-ink" aria-hidden />}
              </button>
            ))}
          </nav>
        </>
      )}

      <TaskDrawer tab={drawer} onTab={setDrawer} onClose={closeDrawer} />
      <NewTaskDialog open={newOpen} onClose={() => setNewOpen(false)} />
      <HelpDialog open={helpOpen} onClose={() => setHelpOpen(false)} />
      <SettingsDialog open={settingsOpen} onClose={() => setSettingsOpen(false)} />
      <Toasts />
    </div>
  );
}

export default function App() {
  return (
    <StoreProvider>
      <Shell />
    </StoreProvider>
  );
}
