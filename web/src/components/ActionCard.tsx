// The card above the graph that asks for the one thing a task needs from you
// (prototype/src/components/ActionCard.tsx): the check loop's approval, the merge,
// a handoff paste, the Antigravity app, a retry or a start. Backed by the real API.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { ArrowRight, ArrowUpRight, Check, Clipboard, ExternalLink, Hourglass, Play, ScanSearch, Sparkles } from "lucide-react";
import { SEAT_INFO, type SeatId, type TableInfo, type TaskInfo } from "../../../shared/types.ts";
import { api } from "../api.ts";
import { useChat, useFill } from "../chairMutations.ts";
import { cx, errorText, prNumber } from "../lib/meta.ts";
import { navigate, planUrl } from "../router.ts";
import { useStartTask, useStopTask, useUpdateTask } from "../taskMutations.ts";
import { keys } from "../useTableEvents.ts";
import { useTaskChecks } from "./Checks.tsx";
import { useTaskRuns } from "./RunHistory.tsx";
import { seatOptionText } from "./TaskForm.tsx";
import { Button, InlineError, LinkButton, SeatDot } from "./ui.tsx";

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
        <div className="flex-1">
          <h3 className="text-base font-semibold text-ink">{title}</h3>
          {children}
        </div>
      </div>
    </section>
  );
}

const fieldClass = "h-10 w-full shrink-0 sm:w-auto sm:flex-1 rounded-md border border-line bg-raised px-3 text-base text-ink placeholder:text-ink-3";

function useRefresh(table: TableInfo, taskId: number) {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: keys.tasks(table.id) });
    void qc.invalidateQueries({ queryKey: keys.checks(taskId) });
    void qc.invalidateQueries({ queryKey: keys.runs(taskId) });
  };
}

export function ActionCard({ table, task: t, tasks }: { table: TableInfo; task: TaskInfo; tasks: TaskInfo[] }) {
  const mode = t.seat ? SEAT_INFO[t.seat].mode : null;
  if (t.id < 0) return null;
  if (t.state === "needs_you") return <ApprovalCard table={table} task={t} />;
  if (t.state === "review") return <ReviewCard table={table} task={t} />;
  if (t.state === "working" && mode === "handoff") return <HandoffCard table={table} task={t} />;
  if (t.state === "working" && mode === "hands-on") return <HandsOnCard table={table} task={t} />;
  if (t.state === "failed") return <FailedCard table={table} task={t} />;
  if (t.state === "todo") return <TodoCard table={table} task={t} tasks={tasks} />;
  if (t.state === "waiting_for_limit") return <LimitCard table={table} task={t} />;
  if (t.state === "done") return <DoneCard table={table} task={t} />;
  return null;
}

/* The check loop asks for your call (A8). */
function ApprovalCard({ table, task: t }: { table: TableInfo; task: TaskInfo }) {
  const checks = useTaskChecks(t.id);
  const last = checks.data?.find((c) => c.source === "check");
  const refresh = useRefresh(table, t.id);
  const [text, setText] = useState("");
  const approve = useMutation({ mutationFn: () => api.approveTask(t.id), onSuccess: refresh });
  const feedback = useMutation({ mutationFn: () => api.sendFeedback(t.id, text.trim()), onSuccess: () => (setText(""), refresh()) });
  const busy = approve.isPending || feedback.isPending;
  const seatName = t.seat ? SEAT_INFO[t.seat].name : "the seat";
  const mine = (t.checker ?? table.checker) === "me";
  const title = last?.error
    ? `The Chair couldn't check round ${last.round}. Your call.`
    : mine
      ? `Round ${t.round} is ready for you to check.`
      : `Round ${t.round} of ${table.maxRounds} is done. The Chair wants your call.`;

  return (
    <Card tone="attention" title={title}>
      <p className="mt-1 text-sm text-ink-2">
        {mine ? "The Checker for this task is you." : t.round >= table.maxRounds ? "That was the last round, so nothing runs until you choose." : "Nothing runs until you choose."}
      </p>
      {last && (last.command || last.problems.length > 0 || last.feedback || last.error) && (
        <div className="mt-3 space-y-2 rounded-md border border-line bg-raised p-3 text-sm">
          {last.command && (
            <div className="flex items-start gap-2">
              <span className={cx("mt-1.5 size-1.5 shrink-0 rounded-full", last.commandPassed ? "bg-good" : "bg-danger")} aria-hidden="true" />
              <span className="text-ink-2">
                <span className="font-medium text-ink">Check command:</span> <code className="font-mono text-xs">{last.command}</code> {last.commandPassed ? "passed" : "failed"}
              </span>
            </div>
          )}
          {last.error && <p className="text-danger">{last.error}</p>}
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
              {last.feedback && <p className="pl-3.5 text-ink-2">Suggestion: {last.feedback}</p>}
            </>
          )}
        </div>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button variant="primary" icon={<Check size={16} />} disabled={busy} aria-busy={approve.isPending ? "true" : undefined} onClick={() => approve.mutate()}>
          {approve.isPending ? "Opening the pull request" : "Approve and open the PR"}
        </Button>
        <span className="text-sm text-ink-3">or send feedback for round {t.round + 1}</span>
      </div>
      {approve.error && <div className="mt-2"><InlineError>{errorText(approve.error)}</InlineError></div>}
      <form
        className="mt-2 flex flex-col gap-2 sm:flex-row"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim()) feedback.mutate();
        }}
      >
        <label htmlFor={`fb-${t.id}`} className="visually-hidden">
          Feedback for {seatName}
        </label>
        <input id={`fb-${t.id}`} value={text} onChange={(e) => setText(e.target.value)} placeholder={`What should ${seatName} change?`} className={fieldClass} />
        <Button type="submit" disabled={busy || !text.trim()} aria-busy={feedback.isPending ? "true" : undefined} icon={<ArrowRight size={16} />}>
          {feedback.isPending ? "Sending" : "Send feedback"}
        </Button>
      </form>
      {feedback.error && <div className="mt-2"><InlineError>{errorText(feedback.error)}</InlineError></div>}
    </Card>
  );
}

/* Finished: the PR is open and only you merge (A12, A14). */
function ReviewCard({ table, task: t }: { table: TableInfo; task: TaskInfo }) {
  const checks = useTaskChecks(t.id);
  const passed = checks.data?.find((c) => c.source === "check" && c.pass === true);
  const refresh = useRefresh(table, t.id);
  const [changes, setChanges] = useState(false);
  const [text, setText] = useState("");
  const feedback = useMutation({ mutationFn: () => api.sendFeedback(t.id, text.trim()), onSuccess: () => (setText(""), setChanges(false), refresh()) });
  const done = useUpdateTask(table, t.id);
  const pr = prNumber(t.prUrl);

  const changesForm = changes && (
    <form
      className="mt-2 flex flex-col gap-2 sm:flex-row"
      onSubmit={(e) => {
        e.preventDefault();
        if (text.trim()) feedback.mutate();
      }}
    >
      <label htmlFor={`ch-${t.id}`} className="visually-hidden">
        What should change
      </label>
      <input id={`ch-${t.id}`} autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder="What should change?" className={fieldClass} />
      <Button type="submit" disabled={feedback.isPending || !text.trim()} aria-busy={feedback.isPending ? "true" : undefined}>
        {feedback.isPending ? "Sending" : "Start another round"}
      </Button>
    </form>
  );

  if (!t.prUrl)
    return (
      <Card tone="good" icon={<Check size={18} className="text-good" />} title="The Chair passed the answer">
        <p className="mt-1 text-sm text-ink-2">No pull request for this one. Its answer is in the runs and the notes. Mark it done once you've used it.</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button variant="primary" icon={<Check size={16} />} disabled={done.isPending} onClick={() => done.mutate({ state: "done" })}>
            Mark it done
          </Button>
          <Button onClick={() => setChanges((c) => !c)} aria-expanded={changes}>
            Ask for changes
          </Button>
        </div>
        {changesForm}
        {(done.error ?? feedback.error) && <div className="mt-2"><InlineError>{errorText(done.error ?? feedback.error)}</InlineError></div>}
      </Card>
    );

  return (
    <Card tone="good" icon={<Check size={18} className="text-good" />} title={`Passed${passed ? ` in round ${passed.round}` : ""}. ${pr !== null ? `PR #${pr}` : "The pull request"} is ready to merge.`}>
      <p className="mt-1 text-sm text-ink-2">Roundtable never merges, so this one is yours. It moves to Done once GitHub shows it merged.</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <LinkButton variant="primary" href={t.prUrl} target="_blank" rel="noopener noreferrer">
          Merge on GitHub
          <ArrowUpRight size={16} aria-hidden="true" />
        </LinkButton>
        <Button onClick={() => setChanges((c) => !c)} aria-expanded={changes}>
          Ask for changes
        </Button>
      </div>
      {changesForm}
      {feedback.error && <div className="mt-2"><InlineError>{errorText(feedback.error)}</InlineError></div>}
    </Card>
  );
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

function CancelWaiting({ table, task }: { table: TableInfo; task: TaskInfo }) {
  const stop = useStopTask(table, task.id);
  return (
    <>
      <Button variant="ghost" disabled={stop.isPending} onClick={() => stop.mutate()}>
        Cancel this
      </Button>
      {stop.error && <InlineError>{errorText(stop.error)}</InlineError>}
    </>
  );
}

/* A handoff seat (Gemini app, ChatGPT): copy the prompt, paste the answer back (A5, Step 7). */
function HandoffCard({ table, task: t }: { table: TableInfo; task: TaskInfo }) {
  const seatName = t.seat ? SEAT_INFO[t.seat].name : "the chat app";
  const refresh = useRefresh(table, t.id);
  const handoff = useQuery({ queryKey: ["handoff", t.id, t.runId], queryFn: () => api.handoff(t.id), retry: false, staleTime: Infinity });
  const [copied, setCopied] = useState<"yes" | "no" | null>(null);
  const [answer, setAnswer] = useState("");
  const save = useMutation({ mutationFn: () => api.pasteResult(t.id, answer), onSuccess: refresh });

  return (
    <Card tone="attention" title={`Your turn: carry this over to the ${seatName}`}>
      <p className="mt-1 text-sm text-ink-2">
        The {seatName} can't be driven, so the prompt is ready to paste. Bring the answer back here.
        {handoff.data && handoff.data.files.length > 0 ? ` It holds ${handoff.data.files.join(", ")}.` : ""}
      </p>
      {handoff.isPending && <p className="mt-3 text-sm text-ink-3">Getting the prompt ready.</p>}
      {handoff.error && <div className="mt-3"><InlineError>{errorText(handoff.error)}</InlineError></div>}
      {handoff.data && (
        <>
          <label htmlFor={`hp-${t.id}`} className="visually-hidden">
            Prompt for {seatName}
          </label>
          <textarea
            id={`hp-${t.id}`}
            readOnly
            rows={5}
            value={handoff.data.prompt}
            onFocus={(e) => e.currentTarget.select()}
            className="scroll-quiet mt-3 block w-full resize-y rounded-md border border-line bg-sunken p-3 font-mono text-xs text-ink-2"
          />
          <div className="mt-3 flex flex-wrap gap-2">
            <Button icon={<Clipboard size={16} />} onClick={() => void copyText(handoff.data.prompt).then((ok) => setCopied(ok ? "yes" : "no"))}>
              {copied === "yes" ? "Copied" : "Copy the prompt"}
            </Button>
            {handoff.data.openUrl && (
              <LinkButton href={handoff.data.openUrl} target="_blank" rel="noopener noreferrer">
                Open {seatName}
                <ExternalLink size={14} aria-hidden="true" />
              </LinkButton>
            )}
          </div>
          {copied === "no" && (
            <p className="mt-2 text-sm text-danger" role="status">
              Your browser wouldn't copy it. Click in the box and press Ctrl+C.
            </p>
          )}
        </>
      )}
      <form
        className="mt-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (answer.trim()) save.mutate();
        }}
      >
        <label htmlFor={`ans-${t.id}`} className="mb-1 block text-sm font-medium text-ink">
          Paste the answer
        </label>
        <textarea id={`ans-${t.id}`} rows={3} value={answer} onChange={(e) => setAnswer(e.target.value)} className="w-full resize-y rounded-md border border-line bg-raised p-3 text-base text-ink" />
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Button type="submit" variant="primary" disabled={save.isPending || !answer.trim()} aria-busy={save.isPending ? "true" : undefined}>
            {save.isPending ? "Saving" : "Save the answer"}
          </Button>
          <CancelWaiting table={table} task={t} />
        </div>
        {save.error && <div className="mt-2"><InlineError>{errorText(save.error)}</InlineError></div>}
      </form>
    </Card>
  );
}

/* The Antigravity app: open the task's folder there, work, then say you're done. */
function HandsOnCard({ table, task: t }: { table: TableInfo; task: TaskInfo }) {
  const refresh = useRefresh(table, t.id);
  const open = useMutation({
    mutationFn: async () => {
      const res = await api.openApp(t.id);
      // No app to open: put the folder path on the clipboard instead.
      if (!res.opened) await copyText(res.path);
      return res;
    },
  });
  const done = useMutation({ mutationFn: () => api.taskDone(t.id), onSuccess: refresh });
  const folder = useTaskRuns(t.id).data?.[0]?.worktreePath ?? null;
  return (
    <Card tone="attention" title="Your turn in the Antigravity app">
      <p className="mt-1 text-sm text-ink-2">
        TASK.md and CONTEXT.md are in the task's folder. Work there and commit on {t.branch ?? "its rt/ branch"}. Roundtable moves on once new commits stay quiet for 5 minutes, or press I'm done.
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button variant="primary" icon={<ExternalLink size={16} />} disabled={open.isPending} onClick={() => open.mutate()}>
          {open.isPending ? "Opening" : "Open in Antigravity"}
        </Button>
        <Button icon={<Check size={16} />} disabled={done.isPending} onClick={() => done.mutate()}>
          {done.isPending ? "Finishing" : "I'm done"}
        </Button>
        <CancelWaiting table={table} task={t} />
      </div>
      {open.data && (
        <p className={cx("mt-2 text-sm", open.data.opened ? "text-ink-2" : "text-danger")} role="status">
          {open.data.message}
          {!open.data.opened && " The folder path is copied."}
        </p>
      )}
      {folder && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <code className="font-mono text-xs break-all text-ink-3">{folder}</code>
          <Button size="sm" variant="ghost" onClick={() => void copyText(folder)}>
            Copy folder path
          </Button>
        </div>
      )}
      {(open.error ?? done.error) && <div className="mt-2"><InlineError>{errorText(open.error ?? done.error)}</InlineError></div>}
    </Card>
  );
}

/** Start, or start again. A task with no seat asks which one first (Claude Code is picked). */
function StartControls({ table, task, label, variant = "primary", alsoClaude = false }: { table: TableInfo; task: TaskInfo; label: string; variant?: "primary" | "secondary"; alsoClaude?: boolean }) {
  const start = useStartTask(table, task.id);
  const seats = table.seats.filter((s) => s.enabled);
  const [picking, setPicking] = useState(false);
  const [seat, setSeat] = useState<SeatId | "">(seats.some((s) => s.seat === "claude") ? "claude" : (seats[0]?.seat ?? ""));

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
          {seats.map((s) => (
            <option key={s.seat} value={s.seat}>
              {seatOptionText(s)}
            </option>
          ))}
        </select>
        <Button type="submit" variant="primary" icon={<Play size={16} />} disabled={!seat || start.isPending} aria-busy={start.isPending ? "true" : undefined}>
          {start.isPending ? "Starting" : "Start"}
        </Button>
        <Button variant="ghost" onClick={() => setPicking(false)}>
          Cancel
        </Button>
        {start.error && <InlineError>{errorText(start.error)}</InlineError>}
      </form>
    );
  }
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2">
      <Button
        variant={variant}
        icon={<Play size={16} />}
        disabled={start.isPending}
        aria-busy={start.isPending ? "true" : undefined}
        onClick={() => (task.seat === null ? setPicking(true) : start.mutate(undefined))}
      >
        {start.isPending ? "Starting" : label}
      </Button>
      {alsoClaude && task.seat === null && (
        <Button icon={<Play size={16} />} disabled={start.isPending} onClick={() => start.mutate({ seat: "claude" })}>
          Start with Claude Code
        </Button>
      )}
      {start.error && <InlineError>{errorText(start.error)}</InlineError>}
    </div>
  );
}

function FailedCard({ table, task: t }: { table: TableInfo; task: TaskInfo }) {
  const runs = useTaskRuns(t.id, t.runId !== null);
  const last = runs.data?.[0];
  return (
    <Card tone="danger" title="This task failed">
      <p className="mt-1 text-sm whitespace-pre-wrap text-ink-2">{last?.error ?? (last?.status === "stopped" ? "You stopped the run." : "The run ended without finishing.")}</p>
      <StartControls table={table} task={t} label="Retry" variant="secondary" />
    </Card>
  );
}

function TodoCard({ table, task: t, tasks }: { table: TableInfo; task: TaskInfo; tasks: TaskInfo[] }) {
  const chat = useChat(table.id);
  const fill = useFill(table.id);
  const openDeps = t.dependsOn.filter((d) => tasks.find((x) => x.id === d)?.state !== "done");
  const seatName = t.seat ? SEAT_INFO[t.seat].name : "its seat";

  if (t.chairFills) {
    const mine = new RegExp(`#${t.id}\\b`);
    const plan = [...(chat.data?.plans ?? [])]
      .reverse()
      .find((p) => p.kind === "fill" && (p.status === "planning" || p.status === "ready") && (mine.test(p.goal) || p.draft?.tasks.some((x) => x.id === t.id)));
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
        {fill.error && <div className="mt-2"><InlineError>{errorText(fill.error)}</InlineError></div>}
        {!t.running && <StartControls table={table} task={t} label={t.seat ? "Start as it is" : "Start with another seat"} variant="secondary" alsoClaude />}
      </Card>
    );
  }
  if (openDeps.length)
    return (
      <Card tone="neutral" title={`Queued behind ${openDeps.map((d) => `#${d}`).join(", ")}`}>
        <p className="mt-1 text-sm text-ink-2">
          {t.queued ? `It starts by itself once ${openDeps.length > 1 ? "those are" : "that one is"} done and ${seatName} is free.` : `It can start once ${openDeps.length > 1 ? "those are" : "that one is"} done.`}
        </p>
      </Card>
    );
  if (t.queued && t.seat)
    return (
      <Card tone="neutral" title={`Queued for ${seatName}`}>
        <p className="mt-1 text-sm text-ink-2">It starts by itself as soon as the seat is free. Each seat takes one queued task at a time.</p>
        <StartControls table={table} task={t} label="Start now" variant="secondary" />
      </Card>
    );
  return (
    <Card tone="neutral" title="Ready to start">
      <p className="mt-1 text-sm text-ink-2">
        {t.seat === null
          ? "No seat yet. Start asks which seat should take it."
          : SEAT_INFO[t.seat].mode === "automatic"
            ? `${seatName} works on an rt/ branch in its own folder. Your folder stays as it is.`
            : SEAT_INFO[t.seat].mode === "handoff"
              ? `Start prepares a prompt for the ${seatName}. You paste it there, then paste the answer back here.`
              : `Start makes the task's own folder on an rt/ branch, ready to open in the ${seatName}.`}
      </p>
      <StartControls table={table} task={t} label="Start" />
    </Card>
  );
}

function LimitCard({ table, task: t }: { table: TableInfo; task: TaskInfo }) {
  const move = useUpdateTask(table, t.id);
  return (
    <Card tone="neutral" icon={<Hourglass size={18} className="text-ink-2" />} title={`Waiting for ${t.seat ? SEAT_INFO[t.seat].name : "the seat"} to come back`}>
      <p className="mt-1 text-sm text-ink-2">It waits for the seat's limit to reset. Move it back to To do to pick another seat or start it by hand.</p>
      <div className="mt-3">
        <Button disabled={move.isPending} onClick={() => move.mutate({ state: "todo" })}>
          Back to To do
        </Button>
      </div>
      {move.error && <div className="mt-2"><InlineError>{errorText(move.error)}</InlineError></div>}
    </Card>
  );
}

function DoneCard({ table, task: t }: { table: TableInfo; task: TaskInfo }) {
  const pr = prNumber(t.prUrl);
  return (
    <Card tone="neutral" icon={<Check size={18} className="text-good" />} title={pr !== null ? `Merged. PR #${pr} is in ${table.baseBranch}.` : "Done"}>
      <p className="mt-1 text-sm text-ink-2">Nothing left to do here.</p>
    </Card>
  );
}

/** While a check runs: what it's doing. Stop sits in the task's header. */
export function CheckingNote({ table, task }: { table: TableInfo; task: TaskInfo }) {
  const mine = (task.checker ?? table.checker) === "me";
  return (
    <Card tone="neutral" icon={<ScanSearch size={18} className="anim-pulse text-ink-2" />} title="Checking the work">
      <p className="mt-1 text-sm text-ink-2">
        {table.checkCommand ? `${table.checkCommand} runs first, then ` : ""}
        {mine ? "it comes to you." : "the Chair reviews the result."}
      </p>
    </Card>
  );
}
