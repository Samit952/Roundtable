// The main screen (A6): tasks on the left, the workflow and chat bar in the
// middle, seats and usage on the right. ?task= in the URL opens the drawer.
import { useQuery } from "@tanstack/react-query";
import { useCallback } from "react";
import type { TableInfo, TaskInfo } from "../../../shared/types.ts";
import { api } from "../api.ts";
import { ChatBar } from "../components/ChatBar.tsx";
import { RunLog } from "../components/RunLog.tsx";
import { SeatPanel } from "../components/SeatPanel.tsx";
import { Shell } from "../components/Shell.tsx";
import { TaskDrawer } from "../components/TaskDrawer.tsx";
import { TaskList } from "../components/TaskList.tsx";
import { Workflow } from "../components/Workflow.tsx";
import { navigate, tableUrl, type DrawerRoute } from "../router.ts";
import { keys, useTableEvents, type LiveStatus } from "../useTableEvents.ts";

const LIVE_TEXT: Record<LiveStatus, string> = { connecting: "Connecting", live: "Live", reconnecting: "Reconnecting" };

function errorText(err: unknown): string | null {
  return err ? (err instanceof Error ? err.message : "Couldn't load this") : null;
}

function TableBar({ table, tables, live }: { table: TableInfo | undefined; tables: TableInfo[] | undefined; live: LiveStatus }) {
  return (
    <div className="tablebar">
      {table && (
        <>
          <label className="visually-hidden" htmlFor="table-picker">
            Table
          </label>
          <select
            id="table-picker"
            className="input select tablebar__picker"
            value={table.id}
            onChange={(e) => navigate(tableUrl(Number(e.target.value)))}
          >
            {(tables ?? [table]).map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
          <span className="chip chip--cool tablebar__branch">{table.baseBranch}</span>
          <span className="chip tablebar__repo">{table.githubRepo ?? "Local only"}</span>
        </>
      )}
      <span className="live" data-live={live} role="status">
        {LIVE_TEXT[live]}
      </span>
    </div>
  );
}

function WorkflowArea({ tasks, error, table, selected, onSelect }: {
  tasks: TaskInfo[] | undefined;
  error: string | null;
  table: TableInfo | undefined;
  selected: number | null;
  onSelect: (id: number) => void;
}) {
  const selectedTask = tasks?.find((t) => t.id === selected);
  return (
    <section className="col col--flow" aria-labelledby="flow-head">
      <div className="col__head">
        <h2 id="flow-head">Workflow</h2>
      </div>
      <div className="flow-wrap">
        {error && (
          <div className="flow-state">
            <div className="notice notice--error" role="alert">
              <p>{error}</p>
            </div>
          </div>
        )}
        {!error && (!tasks || !table) && <div className="flow-state" aria-busy="true"><span className="skeleton skeleton--node" /></div>}
        {tasks && table && tasks.length === 0 && (
          <div className="flow-state">
            <div className="empty empty--flow">
              <p>Nothing on the table yet.</p>
              <p className="empty__hint">
                Type what you want done in the bar below and press Enter. Each task becomes a box here, with arrows for what waits on what.
              </p>
            </div>
          </div>
        )}
        {tasks && table && tasks.length > 0 && <Workflow tasks={tasks} maxRounds={table.maxRounds} selected={selected} onSelect={onSelect} />}
      </div>
      <details className="livelog">
        <summary>
          Live log{selectedTask ? ` for #${selectedTask.id}` : ""}
          {selectedTask?.running && <span className="livelog__running">running</span>}
        </summary>
        {selectedTask?.runId != null ? (
          <div className="livelog__body">
            <RunLog runId={selectedTask.runId} running={selectedTask.running} label={`Live log of task ${selectedTask.id}`} />
          </div>
        ) : (
          <p className="livelog__empty">
            {selectedTask ? "Nothing has run for this task yet." : "Pick a task to follow its log."} Logs stream here while a seat works.
          </p>
        )}
      </details>
      <ChatBar table={table} />
    </section>
  );
}

export function TablePage({ id, drawer }: { id: number; drawer: DrawerRoute }) {
  const live = useTableEvents(id);
  const table = useQuery({ queryKey: keys.table(id), queryFn: () => api.table(id) });
  const tables = useQuery({ queryKey: keys.tables, queryFn: api.tables });
  const tasks = useQuery({ queryKey: keys.tasks(id), queryFn: () => api.tasks(id) });

  const select = useCallback((task: number) => navigate(tableUrl(id, task)), [id]);
  const openNew = useCallback(() => navigate(tableUrl(id, "new")), [id]);
  const close = useCallback(() => navigate(tableUrl(id)), [id]);
  const selected = typeof drawer === "number" ? drawer : null;

  if (table.error) {
    return (
      <Shell>
        <div className="page">
          <div className="notice notice--error" role="alert">
            <p>{errorText(table.error)}</p>
            <div className="actions">
              <button type="button" className="btn" onClick={() => navigate("/")}>
                Back to the welcome page
              </button>
            </div>
          </div>
        </div>
      </Shell>
    );
  }

  return (
    <Shell app bar={<TableBar table={table.data} tables={tables.data} live={live} />}>
      <div className="screen">
        <TaskList table={table.data} tasks={tasks.data} error={errorText(tasks.error)} selected={selected} onSelect={select} onNew={openNew} />
        <WorkflowArea tasks={tasks.data} error={errorText(tasks.error)} table={table.data} selected={selected} onSelect={select} />
        {table.data ? (
          <SeatPanel table={table.data} />
        ) : (
          <section className="col col--seats" aria-busy="true">
            <span className="skeleton skeleton--card" />
          </section>
        )}
        {drawer !== null && table.data && tasks.data && (
          <TaskDrawer table={table.data} tasks={tasks.data} open={drawer} onClose={close} onSelect={select} />
        )}
      </div>
    </Shell>
  );
}
