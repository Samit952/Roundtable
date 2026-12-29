// The main screen (A6): tasks on the
// left, the picked task's workflow and the chat bar in the middle, seats, usage and
// notes on the right. Under 1024px the three become bottom tabs.
// ?task=<id> picks a task, &tab= opens its details, ?task=new the new-task dialog,
// ?plan=<id> the plan editor.
import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Gauge, ListTodo, Workflow as WorkflowIcon } from "lucide-react";
import { NO_SESSION, api } from "../api.ts";
import { useChat } from "../chairMutations.ts";
import { HelpDialog, NewTaskDialog, SettingsDialog } from "../components/Dialogs.tsx";
import { FolderGone } from "../components/FolderGone.tsx";
import { Middle } from "../components/Middle.tsx";
import { PlanEditor } from "../components/PlanReview.tsx";
import { RightPanel } from "../components/RightPanel.tsx";
import { Shell } from "../components/Shell.tsx";
import { DrawerShell, TaskDrawer } from "../components/TaskDrawer.tsx";
import { TaskList } from "../components/TaskList.tsx";
import { TopBar } from "../components/TopBar.tsx";
import { Tour, tourSeen } from "../components/Tour.tsx";
import { isTyping, useMediaQuery } from "../lib/hooks.ts";
import { cx } from "../lib/meta.ts";
import { openPlans } from "../lib/plans.ts";
import { navigate, tableUrl, type DrawerTab, type TaskRoute } from "../router.ts";
import { keys, useTableEvents } from "../useTableEvents.ts";

type MobileTab = "tasks" | "workflow" | "usage";

function errorText(err: unknown): string | null {
  return err ? (err instanceof Error ? err.message : "Couldn't load this") : null;
}

export function TablePage({ id, task, tab, plan }: { id: number; task: TaskRoute; tab: DrawerTab | null; plan: number | null }) {
  const live = useTableEvents(id);
  const table = useQuery({ queryKey: keys.table(id), queryFn: () => api.table(id) });
  const tables = useQuery({ queryKey: keys.tables, queryFn: api.tables });
  const tasks = useQuery({ queryKey: keys.tasks(id), queryFn: () => api.tasks(id) });
  const chat = useChat(id);
  const plans = chat.data?.plans;
  const waitingPlans = useMemo(() => openPlans(plans), [plans]);
  const openPlan = plan !== null ? plans?.find((p) => p.id === plan) : undefined;

  const wide = useMediaQuery("(min-width: 1024px)");
  const narrow = useMediaQuery("(max-width: 640px)");
  const [mobileTab, setMobileTab] = useState<MobileTab>("workflow");
  const [helpOpen, setHelpOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  // The tour opens by itself once, the first time a table has loaded (Step 14).
  const [tourWanted, setTourOpen] = useState(() => !tourSeen());
  const chatRef = useRef<HTMLTextAreaElement>(null);

  const selected = typeof task === "number" ? task : null;
  const selectedTask = selected !== null ? tasks.data?.find((t) => t.id === selected) : undefined;

  const select = useCallback(
    (taskId: number) => {
      navigate(tableUrl(id, taskId));
      setMobileTab("workflow");
    },
    [id],
  );
  // Closing New task without adding one leads back to the task you were at.
  const before = useRef<number | null>(null);
  const openNew = useCallback(() => {
    before.current = selected;
    navigate(tableUrl(id, "new"));
  }, [id, selected]);
  const closeNew = useCallback(() => navigate(tableUrl(id, before.current ?? undefined)), [id]);
  const overview = useCallback(() => navigate(tableUrl(id)), [id]);
  const closeDrawer = useCallback(() => navigate(selected !== null ? tableUrl(id, selected) : tableUrl(id)), [id, selected]);
  const openDrawer = useCallback((t: DrawerTab) => selected !== null && navigate(tableUrl(id, selected, t)), [id, selected]);

  const tourOpen = tourWanted && table.data !== undefined && tasks.data !== undefined;
  const drawerOpen = selected !== null && tab !== null && table.data !== undefined && tasks.data !== undefined;
  const planOpen = plan !== null && table.data !== undefined && tasks.data !== undefined && chat.data !== undefined;
  const panelOpen = drawerOpen || planOpen;
  const anyDialog = task === "new" || helpOpen || settingsOpen || tourOpen || tab !== null || plan !== null;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e) || e.metaKey || e.ctrlKey || e.altKey || anyDialog) return;
      if (e.key === "n" || e.key === "N") {
        e.preventDefault();
        openNew();
      } else if (e.key === "/") {
        e.preventDefault();
        setMobileTab("workflow");
        requestAnimationFrame(() => chatRef.current?.focus());
      } else if (e.key === "?") {
        e.preventDefault();
        setHelpOpen(true);
      } else if ((e.key === "ArrowDown" || e.key === "ArrowUp") && document.activeElement === document.body) {
        // Nothing has the focus yet: start at the picked task, else the first. From there the list moves by itself.
        const card = document.querySelector<HTMLElement>("[data-card][aria-current=true]") ?? document.querySelector<HTMLElement>("[data-card]:enabled");
        card?.focus();
        if (document.activeElement === card) e.preventDefault();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [anyDialog, openNew]);

  // With the board on the screen a failed refresh is only a notice: the board stays, and what you typed with it.
  if (table.error && !table.data) {
    return (
      <Shell>
        <div className="mx-auto max-w-xl p-6">
          <div className="rounded-md border border-[color-mix(in_oklab,var(--danger)_35%,transparent)] bg-danger-soft p-4" role="alert">
            <p className="text-sm">{errorText(table.error)}</p>
            <button type="button" className="mt-3 h-9 rounded-md border border-line bg-raised px-3 text-sm font-medium" onClick={() => navigate("/")}>
              Back to the welcome page
            </button>
          </div>
        </div>
      </Shell>
    );
  }

  const needsYou = (tasks.data ?? []).filter((t) => t.state === "needs_you").length;
  const tasksCol = <TaskList table={table.data} tasks={tasks.data} error={errorText(tasks.error)} selected={selected} onSelect={select} onNew={openNew} />;
  const middle = (
    <Middle
      table={table.data}
      tasks={tasks.data}
      error={errorText(tasks.error)}
      task={selectedTask}
      plans={waitingPlans}
      vertical={narrow}
      chatRef={chatRef}
      onSelect={select}
      onOverview={overview}
      onOpenDrawer={openDrawer}
    />
  );
  const right = <RightPanel table={table.data} tasks={tasks.data} onSelect={select} />;

  return (
    <div className="flex h-dvh flex-col overflow-hidden">
      {/* While a panel or the tour lies over it, the page takes no focus and no keys. */}
      <div className="contents" inert={panelOpen || tourOpen}>
        <a href="#main" className="visually-hidden focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[70] focus:rounded focus:bg-raised focus:px-3 focus:py-2">
          Skip to the workflow
        </a>
        <TopBar table={table.data} tables={tables.data} tasks={tasks.data} live={live} onSettings={() => setSettingsOpen(true)} onHelp={() => setHelpOpen(true)} />
        <FolderGone table={table.data} />
        {live === "signed-out" && (
          <p className="shrink-0 border-b border-line bg-danger-soft px-4 py-2 text-sm text-ink" role="alert">
            {NO_SESSION}
          </p>
        )}

        {wide ? (
          <div className="grid min-h-0 flex-1 grid-cols-[290px_minmax(0,1fr)_310px] xl:grid-cols-[320px_minmax(0,1fr)_340px]">
            <div className="min-h-0 border-r border-line" data-tour="tasks">
              {tasksCol}
            </div>
            <main id="main" className="min-h-0">
              {middle}
            </main>
            <div className="min-h-0 border-l border-line" data-tour="seats">
              {right}
            </div>
          </div>
        ) : (
          <>
            <main id="main" className="min-h-0 flex-1">
              <div className={cx("h-full", mobileTab !== "tasks" && "hidden")} data-tour="tasks">
                {tasksCol}
              </div>
              <div className={cx("h-full", mobileTab !== "workflow" && "hidden")}>{middle}</div>
              <div className={cx("h-full", mobileTab !== "usage" && "hidden")} data-tour="seats">
                {right}
              </div>
            </main>
            <nav aria-label="Sections" className="grid shrink-0 grid-cols-3 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)]">
              {(
                [
                  ["tasks", "Tasks", ListTodo, needsYou],
                  ["workflow", "Workflow", WorkflowIcon, 0],
                  ["usage", "Seats", Gauge, 0],
                ] as const
              ).map(([key, label, Icon, count]) => (
                <button
                  key={key}
                  type="button"
                  aria-current={mobileTab === key ? "page" : undefined}
                  onClick={() => setMobileTab(key)}
                  className={cx("relative flex h-14 flex-col items-center justify-center gap-0.5 text-xs font-medium transition-colors", mobileTab === key ? "text-ink" : "text-ink-3")}
                >
                  <span className="relative">
                    <Icon size={20} aria-hidden="true" />
                    {count > 0 && (
                      <span className="tabular absolute -top-1.5 -right-3 grid h-4 min-w-4 place-items-center rounded-full bg-attention px-1 text-xs leading-none font-semibold text-attention-ink">
                        {count}
                      </span>
                    )}
                  </span>
                  {label}
                  {mobileTab === key && <span className="absolute top-0 h-0.5 w-10 rounded-full bg-ink" aria-hidden="true" />}
                </button>
              ))}
            </nav>
          </>
        )}
      </div>

      <div className="contents" inert={tourOpen}>
        {drawerOpen && table.data && tasks.data && (
          <TaskDrawer table={table.data} tasks={tasks.data} taskId={selected} tab={tab} onTab={openDrawer} onClose={closeDrawer} onSelect={select} />
        )}
        {planOpen && table.data && tasks.data && (
          <DrawerShell
            label="The Chair's plan"
            onClose={overview}
            head={<h2 className="text-lg font-semibold">{openPlan ? (openPlan.kind === "goal" ? "The Chair's plan" : "The Chair's details") : "Plan not found"}</h2>}
          >
            <div className="scroll-quiet flex-1 overflow-y-auto p-4">
              {openPlan ? <PlanEditor key={openPlan.id} table={table.data} plan={openPlan} tasks={tasks.data} onDone={overview} /> : <p className="text-sm text-ink-3">This plan is no longer in the thread.</p>}
            </div>
          </DrawerShell>
        )}
      </div>
      <NewTaskDialog open={task === "new"} table={table.data} tasks={tasks.data} onClose={closeNew} onCreated={select} />
      <HelpDialog
        open={helpOpen}
        onClose={() => setHelpOpen(false)}
        onTour={() => {
          setHelpOpen(false);
          setMobileTab("workflow");
          setTourOpen(true);
        }}
      />
      <Tour open={tourOpen} onClose={() => setTourOpen(false)} />
      <SettingsDialog open={settingsOpen} table={table.data} onClose={() => setSettingsOpen(false)} />
    </div>
  );
}
