// The details drawer: a side sheet with
// Overview (details, done-when, order, moves, edit, delete), Log (every run),
// Changes (files and the pull request) and Checks (the Checker and every round).
// The same sheet holds the Chair's plan editor.
import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowUpRight, Check, X } from "lucide-react";
import {
  DIFFICULTIES,
  seatEfforts,
  EFFORT_NAMES,
  KIND_NAMES,
  SEAT_MODELS,
  TASK_KINDS,
  findModel,
  isDifficulty,
  isEffort,
  isTaskKind,
} from "../../../shared/models.ts";
import {
  STATE_LABELS,
  handMoves,
  type TaskChanges,
  type TableInfo,
  type TaskInfo,
} from "../../../shared/types.ts";
import { api } from "../api.ts";
import { editKey, getDraft, sendDraft, setDraft, useDraft } from "../lib/drafts.ts";
import { focusNext } from "../lib/focus.ts";
import { useUsage } from "../lib/hooks.ts";
import { prIsOpen } from "../lib/finished.ts";
import { cx, errorText, prNumber } from "../lib/meta.ts";
import { heldBack } from "../lib/seats.ts";
import { taskPatch, type TaskEdits } from "../lib/taskEdits.ts";
import { DRAWER_TABS, type DrawerTab } from "../router.ts";
import { useUpdateTask } from "../taskMutations.ts";
import { keys } from "../useTableEvents.ts";
import { formatTime, queuedText, roundText } from "./bits.tsx";
import { CheckHistory } from "./Checks.tsx";
import { RunHistory } from "./RunHistory.tsx";
import { TaskForm } from "./TaskForm.tsx";
import {
  Button,
  IconButton,
  InlineError,
  LinkButton,
  SeatBadge,
  StateBadge,
} from "./ui.tsx";

const TAB_LABEL: Record<DrawerTab, string> = {
  overview: "Overview",
  log: "Log",
  changes: "Changes",
  checks: "Checks",
};

/** The side sheet: focus moves in when it opens and back when it closes; Escape closes it. */
export function DrawerShell({
  label,
  head,
  onClose,
  children,
}: {
  label: string;
  head: ReactNode;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  // Read during the first render, before anything inside the drawer takes focus.
  const [before] = useState(() => document.activeElement as HTMLElement | null);
  useEffect(() => {
    if (!ref.current?.contains(document.activeElement)) ref.current?.focus();
    return () => before?.focus?.();
  }, [before]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <>
      <div
        className="fixed inset-0 z-40 bg-scrim"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        ref={ref}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        className="anim-slide-in fixed inset-y-0 right-0 z-50 flex w-full max-w-[460px] flex-col border-l border-line bg-surface shadow-[var(--shadow)] outline-none"
      >
        <div className="flex items-start gap-3 border-b border-line p-4">
          <div className="min-w-0 flex-1">{head}</div>
          <IconButton label="Close details" onClick={onClose}>
            <X size={18} />
          </IconButton>
        </div>
        {children}
      </div>
    </>
  );
}

type Props = {
  table: TableInfo;
  tasks: TaskInfo[];
  taskId: number;
  tab: DrawerTab;
  onTab: (tab: DrawerTab) => void;
  onClose: () => void;
  onSelect: (id: number) => void;
};

export function TaskDrawer({
  table,
  tasks,
  taskId,
  tab,
  onTab,
  onClose,
  onSelect,
}: Props) {
  const t = tasks.find((x) => x.id === taskId);
  // Words you typed stay for next time; a form you only opened doesn't.
  const close = () => {
    const { value, sending } = getDraft<TaskEdits>(editKey(taskId));
    if (t && value && !sending && Object.keys(taskPatch(t, value, tasks)).length === 0)
      setDraft(editKey(taskId), undefined);
    onClose();
  };
  if (!t) {
    return (
      <DrawerShell
        label="Task not found"
        head={<h2 className="text-lg font-semibold">Task not found</h2>}
        onClose={onClose}
      >
        <p className="p-4 text-sm text-ink-3">
          This task was deleted, maybe in another tab.
        </p>
      </DrawerShell>
    );
  }
  return (
    <DrawerShell
      label={`Task ${t.id} details`}
      onClose={close}
      head={
        <>
          <div className="flex items-center gap-3 text-xs text-ink-3">
            <span className="tabular">Task {t.id}</span>
            <StateBadge state={t.state} />
          </div>
          <h2 className="mt-1 text-lg font-semibold">{t.title}</h2>
          <div className="mt-1.5">
            <SeatBadge seat={t.seat} chairPicks={t.chairFills} />
          </div>
        </>
      }
    >
      <div
        role="tablist"
        aria-label="Task details"
        className="flex gap-1 border-b border-line px-3"
      >
        {DRAWER_TABS.map((x) => (
          <button
            key={x}
            type="button"
            role="tab"
            id={`tab-${x}`}
            aria-selected={tab === x}
            aria-controls="drawer-panel"
            onClick={() => onTab(x)}
            onKeyDown={(e) => {
              const i = DRAWER_TABS.indexOf(tab);
              const next =
                e.key === "ArrowRight"
                  ? DRAWER_TABS[(i + 1) % DRAWER_TABS.length]
                  : e.key === "ArrowLeft"
                    ? DRAWER_TABS[
                        (i + DRAWER_TABS.length - 1) % DRAWER_TABS.length
                      ]
                    : undefined;
              if (next) {
                onTab(next);
                requestAnimationFrame(() =>
                  document.getElementById(`tab-${next}`)?.focus(),
                );
              }
            }}
            tabIndex={tab === x ? 0 : -1}
            className={cx(
              "relative h-10 px-2.5 text-sm font-medium transition-colors",
              tab === x ? "text-ink" : "text-ink-3 hover:text-ink-2",
            )}
          >
            {TAB_LABEL[x]}
            {tab === x && (
              <span
                className="absolute inset-x-2 bottom-0 h-0.5 rounded-full bg-ink"
                aria-hidden="true"
              />
            )}
          </button>
        ))}
      </div>
      <div
        key={tab}
        id="drawer-panel"
        className="scroll-quiet flex-1 overflow-y-auto p-4"
        role="tabpanel"
        aria-labelledby={`tab-${tab}`}
      >
        {tab === "overview" && (
          <Overview
            key={t.id}
            table={table}
            tasks={tasks}
            task={t}
            onClose={onClose}
            onSelect={onSelect}
          />
        )}
        {tab === "log" && (
          <RunHistory taskId={t.id} hasRuns={t.runId !== null} />
        )}
        {tab === "changes" && <Changes table={table} task={t} />}
        {tab === "checks" && <CheckHistory table={table} task={t} />}
      </div>
    </DrawerShell>
  );
}

export function Overview({
  table,
  tasks,
  task: t,
  onClose,
  onSelect,
}: {
  table: TableInfo;
  tasks: TaskInfo[];
  task: TaskInfo;
  onClose: () => void;
  onSelect: (id: number) => void;
}) {
  const usage = useUsage();
  // What you changed so far. It outlives this panel, so the form is still open after a look elsewhere.
  const key = editKey(t.id);
  const draft = useDraft<TaskEdits>(key);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const save = useUpdateTask(table, t.id);
  const move = useUpdateTask(table, t.id);
  const remove = useMutation({
    mutationFn: () => api.deleteTask(t.id),
    onSuccess: onClose,
  });

  const edits = draft.value;
  if (edits) {
    const patch = taskPatch(t, edits, tasks);
    return (
      <TaskForm
        table={table}
        tasks={tasks}
        task={t}
        edits={edits}
        onEdit={draft.set}
        busy={draft.sending}
        error={draft.error}
        onSave={() => {
          if (Object.keys(patch).length === 0) {
            draft.set(undefined);
            focusNext("#task-edit");
          } else void sendDraft(key, edits, () => save.mutateAsync(patch)).then((saved) => focusNext(saved ? "#task-edit" : "#drawer-panel [type=submit]"));
        }}
        onCancel={() => {
          draft.set(undefined);
          focusNext("#task-edit");
        }}
      />
    );
  }

  const waitsFor = tasks.filter((x) => t.dependsOn.includes(x.id));
  const neededBy = tasks.filter((x) => x.dependsOn.includes(t.id));
  // Start and Approve live on the task's card.
  const nextStates = handMoves(t.state);
  // The server moves or deletes nothing while a run or its check is going.
  const busy = t.running ? "the run" : t.state === "checking" ? "the check" : null;
  const round = roundText(t.round, table.maxRounds);
  const queued = queuedText(t, tasks, heldBack(t, table, usage));
  const checker = (t.checker ?? table.checker) === "me" ? "You" : "The Chair";

  return (
    <div className="space-y-5 text-sm">
      {queued && (
        <p className="rounded-md border border-line bg-raised px-3 py-2 text-ink-2">
          {queued}
        </p>
      )}
      <div>
        <h3 className="mb-1 font-semibold">Details</h3>
        <p className="whitespace-pre-wrap text-ink-2 [overflow-wrap:anywhere]">
          {t.details ||
            (t.chairFills
              ? "Just one line so far. The Chair can fill in the rest."
              : "No details.")}
        </p>
      </div>
      <div>
        <h3 className="mb-1.5 font-semibold">Done when</h3>
        {t.acceptance.length ? (
          <ul className="space-y-1.5">
            {t.acceptance.map((a, i) => (
              <li key={i} className="flex gap-2 text-ink-2">
                <Check
                  size={15}
                  className={cx(
                    "mt-0.5 shrink-0",
                    ["review", "done"].includes(t.state)
                      ? "text-good"
                      : "text-ink-3",
                  )}
                  aria-hidden="true"
                />
                <span dir="auto" className="min-w-0">{a}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-ink-3">
            Not written yet. Add some so the check knows what done means.
          </p>
        )}
      </div>
      {(waitsFor.length > 0 || neededBy.length > 0) && (
        <div>
          <h3 className="mb-1.5 font-semibold">Order</h3>
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5">
            {waitsFor.length > 0 && (
              <>
                <dt className="text-ink-3">Waits for</dt>
                <dd>
                  <TaskLinks tasks={waitsFor} onSelect={onSelect} />
                </dd>
              </>
            )}
            {neededBy.length > 0 && (
              <>
                <dt className="text-ink-3">Needed by</dt>
                <dd>
                  <TaskLinks tasks={neededBy} onSelect={onSelect} />
                </dd>
              </>
            )}
          </dl>
        </div>
      )}
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-ink-2">
        {t.whyThisSeat && (
          <>
            <dt className="text-ink-3">Why this seat</dt>
            <dd>{t.whyThisSeat}</dd>
          </>
        )}
        <dt className="text-ink-3">Checker</dt>
        <dd>{checker}</dd>
      </dl>
      <Routing table={table} task={t} />
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-ink-2">
        <dt className="text-ink-3">Rounds</dt>
        <dd className="tabular">{round ?? `0 of ${table.maxRounds}`}</dd>
        {t.branch && (
          <>
            <dt className="text-ink-3">Branch</dt>
            <dd className="font-mono text-xs leading-5 break-all">
              {t.branch}
            </dd>
          </>
        )}
        <dt className="text-ink-3">Made</dt>
        <dd>{formatTime(t.createdAt)}</dd>
        <dt className="text-ink-3">Updated</dt>
        <dd>{formatTime(t.updatedAt)}</dd>
      </dl>

      <div>
        <h3 className="mb-1.5 font-semibold">Move</h3>
        {busy ? (
          <p className="text-ink-3">Stop {busy} to move this task by hand.</p>
        ) : nextStates.length > 0 ? (
          <div className="flex flex-wrap gap-2">
            {nextStates.map((s) => (
              <Button
                key={s}
                size="sm"
                disabled={move.isPending}
                onClick={() => move.mutate({ state: s })}
              >
                {s === "todo" ? `Back to ${STATE_LABELS.todo}` : `To ${STATE_LABELS[s].toLowerCase()}`}
              </Button>
            ))}
          </div>
        ) : (
          <p className="text-ink-3">
            {t.state === "done"
              ? "Done is the end of the line."
              : "Start, on the task's card, is the way on from here."}
          </p>
        )}
        {move.error && (
          <div className="mt-2">
            <InlineError>{errorText(move.error)}</InlineError>
          </div>
        )}
      </div>

      <div className="border-t border-line pt-4">
        {confirmDelete ? (
          <div className="space-y-2" role="group" aria-label="Confirm delete">
            <DeleteQuestion task={t} neededBy={neededBy.length} />
            <div className="flex flex-wrap gap-2">
              <Button
                variant="danger"
                disabled={remove.isPending}
                onClick={() => remove.mutate()}
              >
                Delete
              </Button>
              <Button
                id="task-keep"
                onClick={() => {
                  setConfirmDelete(false);
                  focusNext("#task-delete");
                }}
              >
                Keep it
              </Button>
            </div>
            {remove.error && (
              <InlineError>{errorText(remove.error)}</InlineError>
            )}
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            <Button
              id="task-edit"
              onClick={() => {
                draft.set({});
                focusNext("#drawer-panel [name=title]");
              }}
            >
              Edit
            </Button>
            <Button
              id="task-delete"
              variant="ghost"
              disabled={busy !== null}
              title={busy ? `Stop ${busy} first` : undefined}
              onClick={() => {
                setConfirmDelete(true);
                focusNext("#task-keep");
              }}
            >
              Delete
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

const DIFFICULTY_NAMES = {
  easy: "Easy",
  medium: "Medium",
  hard: "Hard",
} as const;

function Pick({
  label,
  value,
  disabled,
  saving,
  onChange,
  children,
}: {
  label: string;
  value: string;
  disabled: boolean;
  /** Keeps the focus while the last pick is saved. */
  saving: boolean;
  onChange: (v: string) => void;
  children: ReactNode;
}) {
  return (
    <select
      aria-label={label}
      value={value}
      disabled={disabled}
      aria-disabled={saving || undefined}
      onChange={(e) => !saving && onChange(e.target.value)}
      className="h-8 w-full min-w-0 rounded border border-line bg-raised px-1.5 text-sm text-ink-2 disabled:opacity-50 aria-disabled:opacity-50"
    >
      {children}
    </select>
  );
}

/**
 * The task's kind, difficulty, and model and effort pins. "Auto" leaves the pick
 * to Roundtable when each run starts (from usage and past results).
 */
function Routing({ table, task: t }: { table: TableInfo; task: TaskInfo }) {
  const save = useUpdateTask(table, t.id);
  const seatId = t.seat;
  const seat = table.seats.find((s) => s.seat === seatId);
  const seatSays = (v: string | undefined, label: (x: string) => string) =>
    !v || v === "auto" ? "Auto" : v === "default" ? "CLI default" : label(v);
  const efforts = seatId ? seatEfforts(seatId, t.model ?? seat?.model) : [];
  return (
    <div>
      <h3 className="mb-1.5 font-semibold">Model</h3>
      <div className="grid grid-cols-2 gap-2">
        <Pick
          label="Kind"
          value={t.kind ?? ""}
          disabled={t.running}
              saving={save.isPending}
          onChange={(v) => save.mutate({ kind: isTaskKind(v) ? v : null })}
        >
          <option value="">Kind: guess</option>
          {TASK_KINDS.map((k) => (
            <option key={k} value={k}>
              {KIND_NAMES[k]}
            </option>
          ))}
        </Pick>
        <Pick
          label="Difficulty"
          value={t.difficulty ?? ""}
          disabled={t.running}
              saving={save.isPending}
          onChange={(v) =>
            save.mutate({ difficulty: isDifficulty(v) ? v : null })
          }
        >
          <option value="">Difficulty: guess</option>
          {DIFFICULTIES.map((d) => (
            <option key={d} value={d}>
              {DIFFICULTY_NAMES[d]}
            </option>
          ))}
        </Pick>
        {seatId && (
          <>
            <Pick
              label="Model"
              value={t.model ?? ""}
              disabled={t.running}
              saving={save.isPending}
              onChange={(v) => save.mutate({ model: v || null, effort: null })}
            >
              <option value="">
                Seat setting (
                {seatSays(seat?.model, (m) => findModel(seatId, m)?.label ?? m)}
                )
              </option>
              {t.model && !findModel(seatId, t.model) && (
                <option value={t.model}>{t.model}</option>
              )}
              {SEAT_MODELS[seatId].models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </Pick>
            <Pick
              label="Effort"
              value={t.effort ?? ""}
              disabled={t.running}
              saving={save.isPending}
              onChange={(v) => save.mutate({ effort: isEffort(v) ? v : null })}
            >
              <option value="">
                Seat setting (
                {seatSays(seat?.effort, (e) =>
                  isEffort(e) ? EFFORT_NAMES[e] : e,
                )}
                )
              </option>
              {efforts.map((e) => (
                <option key={e} value={e}>
                  {EFFORT_NAMES[e]}
                </option>
              ))}
            </Pick>
          </>
        )}
      </div>
      <p className="mt-1.5 text-ink-3">
        The run log shows the model each run used and why.
      </p>
      {save.error && (
        <div className="mt-2">
          <InlineError>{errorText(save.error)}</InlineError>
        </div>
      )}
    </div>
  );
}

const FILE_STATUS: Record<string, string> = {
  A: "added",
  M: "changed",
  D: "deleted",
  R: "renamed",
  C: "copied",
  T: "type changed",
};

/** Every file the task's branch changes, over all its rounds. */
export function ChangeList({ changes, baseBranch, running }: { changes: TaskChanges; baseBranch: string; running: boolean }) {
  const total = changes.files.length + changes.more;
  const later = running && (
    <p className="text-ink-3">
      What the run is changing now is counted when it ends.
    </p>
  );
  if (total === 0)
    return later || <p className="text-ink-3">No files changed.</p>;
  return (
    <>
      <p className="text-ink-2">
        {total} {total === 1 ? "file" : "files"}
        {changes.branch && (
          <>
            {" "}
            on <span className="font-mono text-xs">{changes.branch}</span>
          </>
        )}
        {changes.compared ? (
          <>
            , against <span className="font-mono text-xs">{baseBranch}</span>
          </>
        ) : (
          ", over all its runs"
        )}
      </p>
      <ul className="divide-y divide-line rounded-md border border-line">
        {changes.files.map((f) => (
          <li key={f.path} className="flex items-center gap-3 px-3 py-2">
            <span
              className="flex-1 truncate font-mono text-xs"
              title={f.path}
            >
              {f.path}
            </span>
            <span
              className={cx(
                "text-xs",
                f.status === "A"
                  ? "text-good"
                  : f.status === "D"
                    ? "text-danger"
                    : "text-ink-3",
              )}
            >
              {FILE_STATUS[f.status] ?? f.status}
            </span>
          </li>
        ))}
        {changes.more > 0 && (
          <li className="px-3 py-2 text-xs text-ink-3">
            and {changes.more} more
          </li>
        )}
      </ul>
      {later}
    </>
  );
}

/** What the task's branch changes, its issue and the pull request. */
export function Changes({ table, task: t }: { table: TableInfo; task: TaskInfo }) {
  const changes = useQuery({
    queryKey: keys.changes(t.id),
    queryFn: () => api.taskChanges(t.id),
    enabled: t.runId !== null,
  });
  const pr = prNumber(t.prUrl);
  return (
    <div className="space-y-4 text-sm">
      {t.prUrl && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-line bg-raised px-3 py-2.5">
          <span className="text-ink-2">
            {pr !== null ? `Pull request #${pr}` : "The pull request"}{" "}
            {t.prState === "merged" ? "is merged." : t.prState === "closed" ? "was closed without merging." : prIsOpen(t) ? "is open on GitHub." : "is on GitHub."}
          </span>
          <LinkButton
            size="sm"
            href={t.prUrl}
            target="_blank"
            rel="noopener noreferrer"
          >
            Open
            <ArrowUpRight size={14} aria-hidden="true" />
          </LinkButton>
        </div>
      )}
      {t.issueUrl && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-line bg-raised px-3 py-2.5">
          <span className="text-ink-2">
            {issueNumber(t.issueUrl) !== null
              ? `Issue #${issueNumber(t.issueUrl)}`
              : "The issue"}{" "}
            {t.state === "done" ? "is on GitHub." : table.issuesSync ? "on GitHub closes when this task is done." : "is on GitHub. Issues sync is off, so it stays open until you close it there."}
          </span>
          <LinkButton
            size="sm"
            href={t.issueUrl}
            target="_blank"
            rel="noopener noreferrer"
          >
            Open
            <ArrowUpRight size={14} aria-hidden="true" />
          </LinkButton>
        </div>
      )}
      {t.runId === null ? (
        <p className="text-ink-3">No code changes yet.</p>
      ) : changes.data ? (
        <ChangeList
          changes={changes.data}
          baseBranch={table.baseBranch}
          running={t.running}
        />
      ) : changes.error ? (
        <InlineError>{errorText(changes.error)}</InlineError>
      ) : (
        <p className="text-ink-3">Loading the changes.</p>
      )}
    </div>
  );
}

/** Asks before a task goes, and names what of it stays on GitHub: Roundtable won't know those any more. */
export function DeleteQuestion({ task: t, neededBy }: { task: TaskInfo; neededBy: number }) {
  const open = [
    t.prUrl && prIsOpen(t) ? { url: t.prUrl, name: `pull request #${prNumber(t.prUrl) ?? ""}` } : null,
    t.issueUrl && t.state !== "done" ? { url: t.issueUrl, name: `issue #${issueNumber(t.issueUrl) ?? ""}` } : null,
  ].filter((x) => x !== null);
  return (
    <p className="text-ink">
      Delete this task?
      {neededBy > 0 && ` ${neededBy === 1 ? "One task waits" : `${neededBy} tasks wait`} for it and will stop waiting.`}
      {open.length > 0 && " Its "}
      {open.map((x, i) => (
        <span key={x.url}>
          {i > 0 && " and "}
          <a href={x.url} target="_blank" rel="noopener noreferrer" className="underline decoration-line-strong underline-offset-2 hover:decoration-ink">
            {x.name}
          </a>
        </span>
      ))}
      {open.length > 0 && ` ${open.length === 1 ? "stays" : "stay"} open on GitHub.`}
    </p>
  );
}

function TaskLinks({
  tasks,
  onSelect,
}: {
  tasks: TaskInfo[];
  onSelect: (id: number) => void;
}) {
  return (
    <ul className="space-y-1">
      {tasks.map((x) => (
        <li key={x.id} className="flex items-center justify-between gap-2">
          <button
            type="button"
            className="min-w-0 truncate text-left text-ink underline decoration-line-strong underline-offset-2 hover:decoration-ink"
            onClick={() => onSelect(x.id)}
          >
            <span className="tabular text-ink-3">#{x.id}</span> <bdi>{x.title}</bdi>
          </button>
          <StateBadge state={x.state} />
        </li>
      ))}
    </ul>
  );
}

function issueNumber(url: string): number | null {
  const m = /\/issues\/(\d+)$/.exec(url);
  return m ? Number(m[1]) : null;
}
