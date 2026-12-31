// The card above the graph that asks for the one thing a task needs from you
// the check loop's approval, the merge,
// a retry or a start. Backed by the real API.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { ArrowRight, ArrowUpRight, Check, Hourglass, Play, ScanSearch, Sparkles } from "lucide-react";
import { SEAT_INFO, holdKind, shownPct, type PushHold, type PushHoldItem, type RunInfo, type SeatId, type TableInfo, type TaskInfo } from "../../../shared/types.ts";
import { highestUse, seatProblem } from "../../../shared/usable.ts";
import { whenText } from "../../../shared/when.ts";
import { api } from "../api.ts";
import { useChat, useFill } from "../chairMutations.ts";
import { feedbackKey, getDraft, sendDraft, useTextDraft } from "../lib/drafts.ts";
import { focusNext } from "../lib/focus.ts";
import { finishedText, onBranch, reviewText, doneText } from "../lib/finished.ts";
import { callText, callTitle, stoppedText, youCheck } from "../lib/calls.ts";
import { useUsage } from "../lib/hooks.ts";
import { cx, errorText, tooLong } from "../lib/meta.ts";
import { heldBack, seatChoices, suggestedSeat } from "../lib/seats.ts";
import { newestFill } from "../lib/plans.ts";
import { navigate, planUrl } from "../router.ts";
import { useStartTask, useUpdateTask } from "../taskMutations.ts";
import { keys } from "../useTableEvents.ts";
import { useTaskChecks } from "./Checks.tsx";
import { NoTests } from "./NoTests.tsx";
import { useTaskRuns } from "./RunHistory.tsx";
import { submitOnEnter } from "./TaskForm.tsx";
import { Button, InlineError, LinkButton, SeatDot, TooLong } from "./ui.tsx";

type Tone = "attention" | "good" | "neutral" | "danger";

function Card({ tone, title, children, icon }: { tone: Tone; title: ReactNode; children?: ReactNode; icon?: ReactNode }) {
  return (
    <section
      aria-label="What this task needs"
      className={cx(
        "anim-fade-up rounded-lg border p-4",
        tone === "attention" && "border-[color-mix(in_oklab,var(--attention)_40%,transparent)] bg-attention-soft",
        tone === "good" && "border-[color-mix(in_oklab,var(--good)_35%,transparent)] bg-good-soft",
        tone === "danger" && "border-[color-mix(in_oklab,var(--danger)_35%,transparent)] bg-danger-soft",
        tone === "neutral" && "border-line bg-surface",
      )}
    >
      <div className="flex items-start gap-2.5">
        {icon && <span className="mt-0.5 shrink-0">{icon}</span>}
        <div className="min-w-0 flex-1">
          <h3 className="text-base font-semibold text-ink">{title}</h3>
          {children}
        </div>
      </div>
    </section>
  );
}

const fieldClass = "w-full resize-y rounded-md border border-line bg-raised px-3 py-2 text-base text-ink placeholder:text-ink-3";

/** The longest feedback the server takes (server/chair/check.ts). */
const MAX_FEEDBACK = 8000;

/** The feedback box, the same one in Needs you and Review: what you typed follows the task. */
function FeedbackForm({ table, task: t, label, placeholder, send, sendIcon, busy = false, focus = false, onSent }: { table: TableInfo; task: TaskInfo; label: string; placeholder: string; send: string; sendIcon?: ReactNode; busy?: boolean; focus?: boolean; onSent?: () => void }) {
  const draft = useTextDraft(feedbackKey(t.id));
  const refresh = useRefresh(table, t.id);
  const words = draft.text.trim();
  const off = busy || draft.sending || !words || tooLong(words, MAX_FEEDBACK) !== null;
  const submit = async () => {
    if (off) return;
    if (await sendDraft(feedbackKey(t.id), draft.text, (text) => api.sendFeedback(t.id, text.trim()))) {
      refresh();
      onSent?.();
    }
  };
  return (
    <form
      className="mt-2"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <div className="flex flex-col items-stretch gap-2 sm:flex-row sm:items-end">
        <label htmlFor={`fb-${t.id}`} className="visually-hidden">
          {label}
        </label>
        <textarea id={`fb-${t.id}`} autoFocus={focus} rows={1} value={draft.text} onChange={(e) => draft.set(e.target.value)} onKeyDown={submitOnEnter} placeholder={placeholder} title="Enter sends it, Shift+Enter starts a new line" className={cx(fieldClass, "max-h-56 min-w-0 [field-sizing:content] sm:flex-1")} />
        <Button type="submit" disabled={off} aria-busy={draft.sending ? "true" : undefined} icon={sendIcon}>
          {draft.sending ? "Sending" : send}
        </Button>
      </div>
      <TooLong text={words} max={MAX_FEEDBACK} />
      {draft.error && <div className="mt-2"><InlineError>{draft.error}</InlineError></div>}
    </form>
  );
}

function useRefresh(table: TableInfo, taskId: number) {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: keys.tasks(table.id) });
    void qc.invalidateQueries({ queryKey: keys.checks(taskId) });
    void qc.invalidateQueries({ queryKey: keys.runs(taskId) });
  };
}

export function ActionCard({ table, task: t, tasks }: { table: TableInfo; task: TaskInfo; tasks: TaskInfo[] }) {
  if (t.id < 0) return null;
  if (t.state === "needs_you") return <ApprovalCard table={table} task={t} />;
  if (t.state === "review") return <ReviewCard table={table} task={t} />;
  if (t.state === "failed") return <FailedCard table={table} task={t} tasks={tasks} />;
  if (t.state === "todo") return <TodoCard table={table} task={t} tasks={tasks} />;
  if (t.state === "waiting_for_limit") return <LimitCard table={table} task={t} />;
  if (t.state === "done") return <DoneCard table={table} task={t} />;
  return null;
}

/** Git refused to commit the seat's work: what it said, where the files are, and what to do. */
export function CommitRefused({ run }: { run: RunInfo }) {
  return (
    <>
      <p className="mt-1 text-sm text-ink-2">Nothing was checked or pushed. Fix what git names below, then commit again. You can also send it back as feedback.</p>
      <div className="mt-3 space-y-2 rounded-md border border-line bg-raised p-3 text-sm">
        <p className="font-medium text-ink">Git said:</p>
        <p className="max-h-48 overflow-auto font-mono text-xs break-words whitespace-pre-wrap text-ink-2">{run.commitError}</p>
        {run.worktreePath && (
          <p className="break-all text-ink-2">
            The files are safe in <code className="font-mono text-xs">{run.worktreePath}</code>
          </p>
        )}
      </div>
    </>
  );
}

/** What the card says about a stopped push. */
const HELD: Record<PushHoldItem["kind"], { title: string; text: string }> = {
  secret: {
    title: "Not pushed: the branch holds what looks like a secret.",
    text: "Nothing left your computer. Send feedback to have it taken out, or push it as it is if it isn't a real secret.",
  },
  conflict: {
    title: "Not pushed: some files still hold a merge conflict.",
    text: "Send feedback to have it resolved. If those lines belong in the file, push it as it is.",
  },
  missing: {
    title: "Not pushed: some of the work isn't in the branch.",
    text: "Send feedback to have it fixed, or push the branch without it.",
  },
};

/** What stopped a push, one line per file. */
export function PushHoldList({ hold }: { hold: PushHold }) {
  return (
    <ul className="mt-3 max-h-60 space-y-1 overflow-y-auto rounded-md border border-line bg-raised p-3 text-sm text-ink-2">
      {hold.items.map((i, n) => (
        <li key={n}>
          <code className="font-mono text-xs break-all text-ink">{i.file}</code>
          {i.line === null ? "" : `, line ${i.line}`}: {i.what}
        </li>
      ))}
    </ul>
  );
}

/* The check loop asks for your call (A8). */
function ApprovalCard({ table, task: t }: { table: TableInfo; task: TaskInfo }) {
  const checks = useTaskChecks(t.id);
  const last = checks.data?.find((c) => c.source === "check");
  const runs = useTaskRuns(t.id, t.runId !== null);
  const refused = runs.data?.find((r) => r.commitError !== null);
  const refresh = useRefresh(table, t.id);
  const sending = useTextDraft(feedbackKey(t.id)).sending;
  const commit = useMutation({ mutationFn: () => api.commitTask(t.id), onSettled: refresh });
  const approve = useMutation({ mutationFn: (pushAnyway?: string) => api.approveTask(t.id, pushAnyway), onSettled: refresh });
  const stop = useMutation({ mutationFn: () => api.stopTask(t.id), onSettled: refresh });
  // Pressed here, or before you looked elsewhere, or in another window.
  const approving = approve.isPending || t.pressed === "approve";
  const committing = commit.isPending || t.pressed === "commit";
  const busy = approving || sending || committing;
  const seatName = t.seat ? SEAT_INFO[t.seat].name : "the seat";
  const mine = youCheck(t, table);
  const hold = t.pushHold;
  // The check couldn't be made: with the cause fixed, the same work can be checked again.
  const unchecked = !refused && !hold && last?.pass === null && !!last.error;
  const held = hold ? HELD[holdKind(hold.items)] : null;
  const title = refused ? "Git refused to commit the work." : held ? held.title : callTitle(t, table, checks.data);

  return (
    <Card tone="attention" title={title}>
      {refused ? (
        <CommitRefused run={refused} />
      ) : (
        <p className="mt-1 text-sm text-ink-2">
          {callText(busy, held?.text ?? null, mine, last, t.round >= table.maxRounds)}
        </p>
      )}
      {!refused && last && (last.command || last.problems.length > 0 || last.feedback || last.error) && (
        <div className="mt-3 space-y-2 rounded-md border border-line bg-raised p-3 text-sm">
          {last.command && (
            <div className="flex items-start gap-2">
              <span className={cx("mt-1.5 size-1.5 shrink-0 rounded-full", last.commandPassed ? "bg-good" : "bg-danger")} aria-hidden="true" />
              <span className="min-w-0 text-ink-2">
                <span className="font-medium text-ink">Check command:</span> <code className="font-mono text-xs">{last.command}</code> {last.commandPassed ? "passed" : "failed"}
              </span>
            </div>
          )}
          {last.commandPassed === false && last.commandOutput && (
            <details>
              <summary className="cursor-pointer text-xs text-ink-3 hover:text-ink-2">What it said</summary>
              <pre className="scroll-quiet mt-1 max-h-56 overflow-auto rounded-md border border-line bg-sunken p-2 font-mono text-xs whitespace-pre-wrap text-ink-2">{last.commandOutput}</pre>
            </details>
          )}
          {last.error && <p className="whitespace-pre-wrap text-danger [overflow-wrap:anywhere]">{last.error}</p>}
          {(last.problems.length > 0 || last.feedback) && (
            <>
              <div className="flex items-center gap-2">
                <SeatDot seat={table.chairSeat} size={6} />
                <span className="font-medium text-ink">{last.checker === "me" ? "You said:" : "The Chair says:"}</span>
              </div>
              {last.problems.length > 0 && (
                <ul className="space-y-1 pl-3.5 text-ink-2">
                  {last.problems.map((p, i) => (
                    <li key={i} className="list-disc marker:text-ink-3">
                      {p}
                    </li>
                  ))}
                </ul>
              )}
              {last.feedback && <p className="pl-3.5 text-ink-2">Suggestion: <bdi>{last.feedback}</bdi></p>}
            </>
          )}
        </div>
      )}
      {hold && <PushHoldList hold={hold} />}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {refused && (
          <Button variant="primary" icon={<Check size={16} />} disabled={busy} aria-busy={committing ? "true" : undefined} onClick={() => commit.mutate()}>
            {committing ? "Committing" : "Commit and check"}
          </Button>
        )}
        {unchecked && (
          <Button variant="primary" icon={<ScanSearch size={16} />} disabled={busy} aria-busy={committing ? "true" : undefined} onClick={() => commit.mutate()}>
            {committing ? "Getting ready" : "Check again"}
          </Button>
        )}
        {hold ? (
          <Button variant="danger" disabled={busy} aria-busy={approving ? "true" : undefined} onClick={() => approve.mutate(hold.key)}>
            {approving ? "Opening the pull request" : "Push it anyway"}
          </Button>
        ) : (
          <Button variant={refused || unchecked ? "secondary" : "primary"} icon={refused || unchecked ? undefined : <Check size={16} />} disabled={busy} aria-busy={approving ? "true" : undefined} onClick={() => approve.mutate(undefined)}>
            {table.githubRepo === null ? (approving ? "Approving" : "Approve") : approving ? "Opening the pull request" : "Approve and open the PR"}
          </Button>
        )}
        {busy ? (
          <Button variant="danger" disabled={stop.isPending} onClick={() => stop.mutate()}>
            {stop.isPending ? "Stopping" : "Stop"}
          </Button>
        ) : (
          <span className="text-sm text-ink-2">or send feedback for round {t.round + 1}</span>
        )}
      </div>
      {(stop.error ?? commit.error ?? approve.error) && <div className="mt-2"><InlineError>{errorText(stop.error ?? commit.error ?? approve.error)}</InlineError></div>}
      <FeedbackForm table={table} task={t} label={`Feedback for ${seatName}`} placeholder={`What should ${seatName} change?`} send="Send feedback" sendIcon={<ArrowRight size={16} />} busy={busy} />
    </Card>
  );
}

/* Finished: the PR is open and only you merge (A12, A14). */
function ReviewCard({ table, task: t }: { table: TableInfo; task: TaskInfo }) {
  const checks = useTaskChecks(t.id);
  const last = checks.data?.find((c) => c.source === "check");
  // Open again when you were already writing.
  const [changes, setChanges] = useState(() => getDraft(feedbackKey(t.id)).value !== undefined);
  const done = useUpdateTask(table, t.id);

  const changesForm = changes && (
    <FeedbackForm table={table} task={t} label="What should change" placeholder="What should change?" send="Start another round" focus onSent={() => setChanges(false)} />
  );

  if (!t.prUrl) {
    const f = finishedText(t, table, checks.data?.[0]);
    return (
      <Card tone="good" icon={<Check size={18} className="text-good" />} title={f.title}>
        <p className="mt-1 text-sm text-ink-2 [overflow-wrap:anywhere]">{f.text}</p>
        {onBranch(t) && <NoTests check={last} table={table} />}
        {f.command && (
          <p className="mt-2 text-sm text-ink-2">
            In {table.path}, on {t.baseBranch ?? table.baseBranch}: <code className="rounded-sm bg-raised px-1.5 py-0.5 font-mono text-xs break-all text-ink select-all">{f.command}</code>
          </p>
        )}
        <div className="mt-3 flex flex-wrap gap-2">
          {f.openPr && (
            <LinkButton variant="primary" href={f.openPr} target="_blank" rel="noopener noreferrer">
              Open the pull request
              <ArrowUpRight size={16} aria-hidden="true" />
            </LinkButton>
          )}
          <Button variant={f.openPr ? "secondary" : "primary"} icon={<Check size={16} />} disabled={done.isPending} onClick={() => done.mutate({ state: "done" })}>
            {f.doneLabel}
          </Button>
          <Button onClick={() => setChanges((c) => !c)} aria-expanded={changes}>
            Ask for changes
          </Button>
        </div>
        {changesForm}
        {done.error && <div className="mt-2"><InlineError>{errorText(done.error)}</InlineError></div>}
      </Card>
    );
  }

  const words = reviewText(t, { ...table, baseBranch: t.baseBranch ?? table.baseBranch }, last);
  return (
    <Card tone={words.ready ? "good" : "attention"} icon={words.ready ? <Check size={18} className="text-good" /> : undefined} title={words.title}>
      <p className="mt-1 text-sm text-ink-2">{words.text}</p>
      <NoTests check={last} table={table} />
      <div className="mt-3 flex flex-wrap gap-2">
        <LinkButton variant="primary" href={t.prUrl} target="_blank" rel="noopener noreferrer">
          {words.ready ? "Merge on GitHub" : "Open it on GitHub"}
          <ArrowUpRight size={16} aria-hidden="true" />
        </LinkButton>
        <Button onClick={() => setChanges((c) => !c)} aria-expanded={changes}>
          Ask for changes
        </Button>
        {(t.prState === "closed" || t.prState === "merged") && (
          <Button icon={<Check size={16} />} disabled={done.isPending} onClick={() => done.mutate({ state: "done" })}>
            Mark it done
          </Button>
        )}
      </div>
      {changesForm}
      {done.error && <div className="mt-2"><InlineError>{errorText(done.error)}</InlineError></div>}
    </Card>
  );
}

/** Start, or start again. A task with no seat asks which one first (one that can work is picked; `quick` also gives it a button of its own). */
function StartControls({ table, task, label, variant = "primary", quick = false }: { table: TableInfo; task: TaskInfo; label: string; variant?: "primary" | "secondary"; quick?: boolean }) {
  const start = useStartTask(table, task.id);
  const usage = useUsage();
  const choices = seatChoices(table, usage);
  const suggested = suggestedSeat(table, usage);
  const [picking, setPicking] = useState(false);
  const [picked, setSeat] = useState<SeatId | "">("");
  const seat = picked || (suggested ?? choices[0]?.seat ?? "");

  if (task.seat === null && choices.length === 0) return <p className="mt-3 text-sm text-ink-2">No AI at this table can start it. Turn one on, or install one and sign in.</p>;

  if (picking && task.seat === null) {
    return (
      <form
        className="mt-3 flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (seat) start.mutate({ seat }, { onSuccess: () => setPicking(false) });
        }}
      >
        <label htmlFor={`seat-${task.id}`} className="text-sm text-ink-2">
          Pick a seat
        </label>
        <select id={`seat-${task.id}`} autoFocus value={seat} onChange={(e) => setSeat(e.target.value as SeatId | "")} className="h-10 min-w-48 flex-1 rounded-md border border-line bg-raised px-3 text-sm text-ink">
          {choices.map((s) => (
            <option key={s.seat} value={s.seat}>
              {s.text}
            </option>
          ))}
        </select>
        <Button type="submit" variant="primary" icon={<Play size={16} />} disabled={!seat || start.isPending} aria-busy={start.isPending ? "true" : undefined}>
          {start.isPending ? "Starting" : "Start"}
        </Button>
        <Button
          variant="ghost"
          onClick={() => {
            setPicking(false);
            focusNext(`#start-${task.id}`);
          }}
        >
          Cancel
        </Button>
        {start.error && <InlineError>{errorText(start.error)}</InlineError>}
      </form>
    );
  }
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2">
      <Button
        id={`start-${task.id}`}
        variant={variant}
        icon={<Play size={16} />}
        disabled={start.isPending}
        aria-busy={start.isPending ? "true" : undefined}
        onClick={() => (task.seat === null ? setPicking(true) : start.mutate(undefined))}
      >
        {start.isPending ? "Starting" : label}
      </Button>
      {quick && task.seat === null && suggested && (
        <Button icon={<Play size={16} />} disabled={start.isPending} onClick={() => start.mutate({ seat: suggested })}>
          Start with {SEAT_INFO[suggested].name}
        </Button>
      )}
      {start.error && <InlineError>{errorText(start.error)}</InlineError>}
    </div>
  );
}

/** The tasks it waits for that aren't done yet. */
const openDepsOf = (t: TaskInfo, tasks: TaskInfo[]) => t.dependsOn.filter((d) => tasks.find((x) => x.id === d)?.state !== "done");

function FailedCard({ table, task: t, tasks }: { table: TableInfo; task: TaskInfo; tasks: TaskInfo[] }) {
  const runs = useTaskRuns(t.id, t.runId !== null);
  const last = runs.data?.[0];
  const openDeps = openDepsOf(t, tasks);
  return (
    <Card tone="danger" title="This task failed">
      <p className="mt-1 text-sm whitespace-pre-wrap text-ink-2">{stoppedText(last)}</p>
      {openDeps.length > 0 ? <WaitsLine openDeps={openDeps} tasks={tasks} /> : <StartControls table={table} task={t} label="Retry" variant="secondary" />}
    </Card>
  );
}

/** What a task waits for before it can start, and what you have to do about it. */
export function queuedText(openDeps: number[], tasks: Pick<TaskInfo, "id" | "state">[], queued: boolean, seatName: string, forFiles = false): string {
  const failed = openDeps.filter((d) => tasks.find((t) => t.id === d)?.state === "failed").map((d) => `#${d}`);
  if (failed.length > 0) return `${failed.join(" and ")} stopped before it was finished. Start ${failed.length > 1 ? "those" : "that one"} again, or this task doesn't go on.`;
  if (forFiles) return `It set files aside that ${openDeps.length > 1 ? "other tasks are" : "another task is"} changing. It goes on by itself once ${openDeps.length > 1 ? "those are" : "that one is"} done.`;
  return queued
    ? `It starts by itself once ${openDeps.length > 1 ? "those are" : "that one is"} done and ${seatName} is free.`
    : `It can start once ${openDeps.length > 1 ? "those are" : "that one is"} done.`;
}

/** Stands where Start would be while another task has to be done first. */
function WaitsLine({ openDeps, tasks }: { openDeps: number[]; tasks: TaskInfo[] }) {
  return (
    <p className="mt-3 text-sm text-ink-2">
      Waits for {openDeps.map((d) => `#${d}`).join(", ")}. {queuedText(openDeps, tasks, false, "")}
    </p>
  );
}

function TodoCard({ table, task: t, tasks }: { table: TableInfo; task: TaskInfo; tasks: TaskInfo[] }) {
  const chat = useChat(table.id);
  const fill = useFill(table.id);
  const held = heldBack(t, table, useUsage());
  const forFiles = useTaskChecks(t.id, t.runId !== null).data?.[0]?.kind === "wait";
  const openDeps = openDepsOf(t, tasks);
  const seatName = t.seat ? SEAT_INFO[t.seat].name : "its seat";

  if (t.chairFills) {
    const newest = newestFill(chat.data?.plans, t.id);
    const plan = newest?.status === "planning" || newest?.status === "ready" ? newest : undefined;
    return (
      <Card tone="neutral" icon={<Sparkles size={18} className="text-ink-2" />} title="One line so far. The Chair can fill in the rest.">
        <p className="mt-1 text-sm text-ink-2">
          {plan?.status === "planning"
            ? "The Chair is writing the details for this task."
            : plan?.status === "ready"
              ? "The Chair wrote the details. Look them over and approve."
              : "It writes a title, details, a seat and a done-when list, then shows them to you before anything runs."}
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          {plan?.status === "ready" ? (
            <Button variant="primary" onClick={() => navigate(planUrl(table.id, plan.id))}>
              Review the details
            </Button>
          ) : (
            <Button variant="primary" icon={<Sparkles size={16} />} disabled={plan !== undefined || fill.isPending} aria-busy={fill.isPending ? "true" : undefined} onClick={() => fill.mutate([t.id])}>
              {plan || fill.isPending ? "Asking" : "Ask the Chair"}
            </Button>
          )}
        </div>
        {(fill.error || (newest?.status === "failed" && !fill.isPending)) && <div className="mt-2"><InlineError>{fill.error ? errorText(fill.error) : `The Chair couldn't fill it in. ${newest?.error ?? "Ask again."}`}</InlineError></div>}
        {openDeps.length > 0 ? <WaitsLine openDeps={openDeps} tasks={tasks} /> : !t.running && <StartControls table={table} task={t} label={t.seat ? "Start as it is" : "Start with another seat"} variant="secondary" quick />}
      </Card>
    );
  }
  if (openDeps.length)
    return (
      <Card tone="neutral" title={`${t.queued ? "Queued behind" : "Waits for"} ${openDeps.map((d) => `#${d}`).join(", ")}${t.queued || forFiles ? "" : ", then you start it"}`}>
        <p className="mt-1 text-sm text-ink-2">{[queuedText(openDeps, tasks, t.queued, seatName, forFiles), held?.text].filter(Boolean).join(" ")}</p>
      </Card>
    );
  if (t.queued && t.seat)
    return (
      <Card tone="neutral" title={`Queued for ${seatName}`}>
        <p className="mt-1 text-sm text-ink-2">{held?.text ?? "It starts by itself as soon as the seat is free. Each seat takes one queued task at a time."}</p>
        {!held && <StartControls table={table} task={t} label="Start now" variant="secondary" />}
      </Card>
    );
  return (
    <Card tone="neutral" title="Ready to start">
      <p className="mt-1 text-sm text-ink-2">
        {t.seat === null ? "No seat yet. Start asks which seat should take it." : `${seatName} works on an rt/ branch in its own folder. Your folder stays as it is.`}
      </p>
      <StartControls table={table} task={t} label="Start" />
    </Card>
  );
}

/**
 * A task whose seat is out of usage (A10). The table's rule "Ask me" holds it here
 * with Move and Wait; "Wait" (the table's or this card's) starts it by itself once the
 * seat is back. Moving picks the seat with the most room first.
 */
function LimitCard({ table, task: t }: { table: TableInfo; task: TaskInfo }) {
  const qc = useQueryClient();
  const usage = useQuery({ queryKey: keys.usage, queryFn: api.usage });
  const [picking, setPicking] = useState(false);
  const pick = (on: boolean) => {
    setPicking(on);
    focusNext(on ? "#move-back" : "#move-seat");
  };
  const refresh = () => void qc.invalidateQueries({ queryKey: keys.tasks(table.id) });
  const move = useMutation({ mutationFn: (seat: SeatId) => api.moveSeat(t.id, seat), onSuccess: refresh });
  const wait = useMutation({ mutationFn: () => api.waitForLimit(t.id), onSuccess: refresh });
  const back = useUpdateTask(table, t.id);
  const seatName = t.seat ? SEAT_INFO[t.seat].name : "The seat";
  const out = t.seat ? usage.data?.out[t.seat] : null;
  const rule = t.limitFallback ?? table.limitFallback;
  const error = move.error ?? wait.error ?? back.error;

  const options = table.seats
    .filter((s) => s.seat !== t.seat && seatProblem(s.seat, table, usage.data) === null)
    .map((s) => ({ s, used: highestUse(usage.data?.seats[s.seat]) }))
    .sort((a, b) => (a.used ?? 50) - (b.used ?? 50));

  const picker = (
    <div className="mt-3">
      {options.length === 0 ? (
        <p className="text-sm text-ink-2">No other seat can take it: each one is off, not set up, out of usage or nearly full. Wait for {seatName}, or turn on another seat.</p>
      ) : (
        <>
          <p className="mb-2 text-sm font-medium text-ink">Which seat? The one with the most room is first.</p>
          <ul className="space-y-1.5">
            {options.map((o, i) => (
              <li key={o.s.seat}>
                <button
                  type="button"
                  disabled={move.isPending}
                  onClick={() => move.mutate(o.s.seat)}
                  className="flex w-full items-center gap-3 rounded-md border border-line bg-raised px-3 py-2.5 text-left transition-colors hover:border-line-strong disabled:opacity-60"
                >
                  <SeatDot seat={o.s.seat} size={10} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium text-ink">
                      {SEAT_INFO[o.s.seat].name}
                      {i === 0 && <span className="ml-2 text-xs font-normal text-ink-3">Suggested</span>}
                    </span>
                    <span className="block text-xs text-ink-2">
                      {o.s.role || SEAT_INFO[o.s.seat].defaultRole}. {o.used === null ? "Doesn't report its usage." : `${shownPct(o.used)}% used.`}
                    </span>
                  </span>
                  <ArrowRight size={16} className="text-ink-3" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      <button type="button" id="move-back" className="mt-2 rounded px-1 text-sm text-ink-2 underline-offset-2 hover:underline" onClick={() => pick(false)}>
        Back
      </button>
    </div>
  );

  const errorLine = error && (
    <div className="mt-2">
      <InlineError>{errorText(error)}</InlineError>
    </div>
  );

  if (rule !== "ask" && !picking) {
    return (
      <Card tone="neutral" icon={<Hourglass size={18} className="text-ink-2" />} title={`Waiting for ${seatName} to come back ${out ? (out.until ? whenText(out.until) : "when its limit resets") : "soon"}`}>
        <p className="mt-1 text-sm text-ink-2">
          {out ? "It starts by itself the moment the seat has usage again." : "The seat is back. It starts in a moment."}
          {rule === "move" && " No other seat has room right now. It moves as soon as one has."}
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button id="move-seat" size="sm" onClick={() => pick(true)}>
            Move to another seat instead
          </Button>
          <Button size="sm" variant="ghost" disabled={back.isPending} onClick={() => back.mutate({ state: "todo" })}>
            Back to To do
          </Button>
        </div>
        {errorLine}
      </Card>
    );
  }

  return (
    <Card tone="attention" icon={<Hourglass size={18} className="text-attention" />} title={`${seatName} is out of usage until ${whenText(out?.until ?? null)}.`}>
      <p className="mt-1 text-sm text-ink-2">
        {rule === "ask"
          ? `The table's limit rule is "Ask me", so this task is holding. Move it to another seat, or wait for the reset. If you do neither, it starts when the seat is back.`
          : "Pick the seat to take it over. It starts there by itself."}
      </p>
      {!picking ? (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button id="move-seat" variant="primary" icon={<ArrowRight size={16} />} onClick={() => pick(true)}>
            Move to another seat
          </Button>
          {rule === "ask" && (
            <Button icon={<Hourglass size={16} />} disabled={wait.isPending} onClick={() => wait.mutate()}>
              Wait
            </Button>
          )}
        </div>
      ) : (
        picker
      )}
      {errorLine}
    </Card>
  );
}

function DoneCard({ table, task: t }: { table: TableInfo; task: TaskInfo }) {
  const words = doneText(t, t.baseBranch ?? table.baseBranch);
  return (
    <Card tone="neutral" icon={<Check size={18} className="text-good" />} title={words.title}>
      <p className="mt-1 text-sm text-ink-2">{words.text}</p>
    </Card>
  );
}

/** While a check runs: what it's doing. Stop sits in the task's header. */
export function CheckingNote({ table, task }: { table: TableInfo; task: TaskInfo }) {
  const mine = youCheck(task, table);
  return (
    <Card tone="neutral" icon={<ScanSearch size={18} className="anim-pulse text-ink-2" />} title="Checking the work">
      <p className="mt-1 text-sm text-ink-2">
        {table.checkCommand ? `${table.checkCommand} runs first, then ${mine ? "it" : "the Chair"} ` : mine ? "It " : "The Chair "}
        {mine ? "comes to you." : "reviews the result."}
      </p>
    </Card>
  );
}
