// The card above the graph that asks for the one thing a task needs from you:
// the limit choice, the check loop approval, the merge, a handoff paste.

import { useState, type ReactNode } from "react";
import { ArrowRight, ArrowUpRight, Check, Clipboard, ExternalLink, Hourglass, Play, RotateCcw, Sparkles } from "lucide-react";
import { useStore } from "../state/store";
import { cx, seatMeta } from "../lib/meta";
import type { SeatId, Task } from "../types";
import { Button, SeatDot } from "./ui";

function Shell({ tone, title, children, icon }: { tone: "attention" | "good" | "neutral" | "danger"; title: ReactNode; children?: ReactNode; icon?: ReactNode }) {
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

export function ActionCard({ task: t }: { task: Task }) {
  const { state } = useStore();
  const seat = state.seats.find((s) => s.id === t.seat);

  if (t.state === "needs_you") return <ApprovalCard task={t} />;
  if (t.state === "waiting_for_limit") return <LimitCard task={t} />;
  if (t.state === "review") return <ReviewCard task={t} />;
  if (t.state === "working" && seat?.mode === "handoff") return <HandoffCard task={t} />;
  if (t.state === "working" && seat?.mode === "hands-on") return <HandsOnCard task={t} />;
  if (t.state === "failed") return <FailedCard task={t} />;
  if (t.state === "todo") return <TodoCard task={t} />;
  if (t.state === "done") return <DoneCard task={t} />;
  return null;
}

/* The check loop asks for your approval (PLAN.md A8, step 5). */
function ApprovalCard({ task: t }: { task: Task }) {
  const { actions } = useStore();
  const [text, setText] = useState("");
  const last = t.checks.at(-1);
  return (
    <Shell tone="attention" title={`Round ${t.round} of ${t.maxRounds} is done. The Chair wants your call.`}>
      <p className="mt-1 text-sm text-ink-2">
        {t.round >= t.maxRounds ? "That was the last round, so nothing runs until you choose." : "The Checker for this task is you."}
      </p>
      {last && (
        <div className="mt-3 space-y-2 rounded-md border border-line bg-raised p-3 text-sm">
          <div className="flex items-start gap-2">
            <span className={cx("mt-1 size-1.5 shrink-0 rounded-full", last.command.ok ? "bg-good" : "bg-danger")} aria-hidden />
            <span className="text-ink-2">
              <span className="font-medium text-ink">Check command:</span> {last.command.summary}
            </span>
          </div>
          {last.chair && (
            <>
              <div className="flex items-start gap-2">
                <SeatDot seat="claude" size={6} />
                <span className="-mt-1 text-ink-2">
                  <span className="font-medium text-ink">The Chair says:</span>
                </span>
              </div>
              <ul className="space-y-1 pl-3.5 text-ink-2">
                {last.chair.problems.map((p) => (
                  <li key={p} className="list-disc marker:text-ink-3">
                    {p}
                  </li>
                ))}
              </ul>
              {last.chair.feedback && <p className="pl-3.5 text-ink-2">Suggestion: {last.chair.feedback}</p>}
            </>
          )}
        </div>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button variant="primary" icon={<Check size={16} />} onClick={() => actions.approve(t.id)}>
          Approve and open the PR
        </Button>
        <span className="text-sm text-ink-3">or send feedback for round {t.round + 1}</span>
      </div>
      <form
        className="mt-2 flex flex-col gap-2 sm:flex-row"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim()) {
            actions.feedback(t.id, text.trim());
            setText("");
          }
        }}
      >
        <label htmlFor={`fb-${t.id}`} className="sr-only">
          Feedback for {seatMeta[t.seat ?? "claude"].name}
        </label>
        <input
          id={`fb-${t.id}`}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Darken the tag background one step"
          className="h-10 flex-1 rounded-md border border-line bg-raised px-3 text-base text-ink placeholder:text-ink-3 focus-visible:outline-2"
        />
        <Button type="submit" disabled={!text.trim()} icon={<ArrowRight size={16} />}>
          Send feedback
        </Button>
      </form>
    </Shell>
  );
}

/* Limit fallback: Move or Wait (PLAN.md A10). */
function LimitCard({ task: t }: { task: Task }) {
  const { state, actions } = useStore();
  const seat = state.seats.find((s) => s.id === t.seat)!;
  const [picking, setPicking] = useState(false);
  const options: { id: SeatId; why: string; pick?: boolean }[] = [
    { id: "agy-app", why: "Same tools, you steer it. Not limited right now.", pick: true },
    { id: "claude", why: "Can write the reel script and captions, not render video. 42% of its 5-hour window left." },
  ];

  if (t.limitChoice === "wait" && !picking)
    return (
      <Shell tone="neutral" icon={<Hourglass size={18} className="text-ink-2" />} title={`Waiting for ${seat.name} to reset ${seat.outUntil ?? "soon"}`}>
        <p className="mt-1 text-sm text-ink-2">It starts by itself the moment the limit resets. You'll get a push.</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button size="sm" onClick={() => setPicking(true)}>
            Move to another seat instead
          </Button>
          <Button size="sm" variant="ghost" onClick={() => actions.clearLimit(seat.id)}>
            Pretend the limit reset
          </Button>
        </div>
      </Shell>
    );

  return (
    <Shell tone="attention" icon={<Hourglass size={18} className="text-attention" />} title={`${seat.name} hit its limit. It resets ${seat.outUntil ?? "soon"}.`}>
      <p className="mt-1 text-sm text-ink-2">Your limit rule is "Ask me", so this task is holding. Move it to another seat, or wait for the reset.</p>
      {!picking ? (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button variant="primary" icon={<ArrowRight size={16} />} onClick={() => setPicking(true)}>
            Move to another seat
          </Button>
          <Button icon={<Hourglass size={16} />} onClick={() => actions.waitForLimit(t.id)}>
            Wait
          </Button>
        </div>
      ) : (
        <div className="mt-3">
          <p className="mb-2 text-sm font-medium text-ink">Which seat? The Chair suggests the first.</p>
          <ul className="space-y-1.5">
            {options.map((o) => (
              <li key={o.id}>
                <button
                  type="button"
                  onClick={() => actions.moveToSeat(t.id, o.id)}
                  className="flex w-full items-center gap-3 rounded-md border border-line bg-raised px-3 py-2.5 text-left transition-colors hover:border-line-strong"
                >
                  <SeatDot seat={o.id} size={10} />
                  <span className="flex-1">
                    <span className="block text-sm font-medium text-ink">
                      {seatMeta[o.id].name}
                      {o.pick && <span className="ml-2 text-xs font-normal text-ink-3">Chair's pick</span>}
                    </span>
                    <span className="block text-xs text-ink-2">{o.why}</span>
                  </span>
                  <ArrowRight size={16} className="text-ink-3" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
          <button type="button" className="mt-2 rounded px-1 text-sm text-ink-2 underline-offset-2 hover:underline" onClick={() => setPicking(false)}>
            Back
          </button>
        </div>
      )}
    </Shell>
  );
}

/* Finished: the PR is open and only you merge (PLAN.md A12, A14 rule 3). */
function ReviewCard({ task: t }: { task: Task }) {
  const { actions } = useStore();
  const [changes, setChanges] = useState(false);
  const [text, setText] = useState("");
  const passed = t.checks.at(-1);
  if (!t.pr)
    return (
      <Shell tone="good" icon={<Check size={18} className="text-good" />} title="The Chair passed the answer">
        <p className="mt-1 text-sm text-ink-2">No code changed, so there's no PR. The answer is saved as a note for the other seats.</p>
        <div className="mt-3">
          <Button variant="primary" icon={<Check size={16} />} onClick={() => actions.markDone(t.id)}>
            Mark it done
          </Button>
        </div>
      </Shell>
    );
  return (
    <Shell tone="good" icon={<Check size={18} className="text-good" />} title={`Passed${passed ? ` in round ${passed.round}` : ""}. PR #${t.pr.number} is ready to merge.`}>
      <p className="mt-1 text-sm text-ink-2">
        {t.pr.files} files changed, <span className="tabular text-good">+{t.pr.additions}</span> <span className="tabular text-danger">−{t.pr.deletions}</span>. Roundtable never merges, so this one is yours. It moves to Done once GitHub shows it merged.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <a
          href={t.pr.url}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(e) => {
            e.preventDefault();
            actions.pretendMerged(t.id);
          }}
          className="inline-flex h-10 items-center gap-1.5 rounded-md bg-invert px-3.5 text-sm font-medium text-invert-ink transition-opacity hover:opacity-90"
        >
          Merge on GitHub
          <ArrowUpRight size={16} aria-hidden />
        </a>
        <Button onClick={() => setChanges((c) => !c)} aria-expanded={changes}>
          Ask for changes
        </Button>
      </div>
      {changes && (
        <form
          className="mt-2 flex flex-col gap-2 sm:flex-row"
          onSubmit={(e) => {
            e.preventDefault();
            if (text.trim()) actions.feedback(t.id, text.trim());
          }}
        >
          <label htmlFor={`ch-${t.id}`} className="sr-only">
            What should change
          </label>
          <input
            id={`ch-${t.id}`}
            autoFocus
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="What should change?"
            className="h-10 flex-1 rounded-md border border-line bg-raised px-3 text-base placeholder:text-ink-3"
          />
          <Button type="submit" disabled={!text.trim()}>
            Start another round
          </Button>
        </form>
      )}
    </Shell>
  );
}

function HandoffCard({ task: t }: { task: Task }) {
  const { actions } = useStore();
  const [answer, setAnswer] = useState("");
  const seatName = seatMeta[t.seat!].name;
  const openUrl = t.seat === "chatgpt" ? "https://chatgpt.com/" : "https://gemini.google.com/app";
  return (
    <Shell tone="attention" title={`Your turn: carry this over to the ${seatName}`}>
      <p className="mt-1 text-sm text-ink-2">The {seatName} can't be driven, so the prompt is ready to paste. Bring the answer back here.</p>
      <pre className="scroll-quiet mt-3 max-h-36 overflow-auto rounded-md border border-line bg-sunken p-3 font-mono text-xs whitespace-pre-wrap text-ink-2">{t.handoffPrompt}</pre>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button
          icon={<Clipboard size={16} />}
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(t.handoffPrompt ?? "");
              actions.toast("Prompt copied", "good");
            } catch {
              actions.toast("Couldn't copy here. Select the text and copy it.");
            }
          }}
        >
          Copy the prompt
        </Button>
        <a href={openUrl} target="_blank" rel="noopener noreferrer" className="inline-flex h-10 items-center gap-1.5 rounded-md border border-line bg-raised px-3.5 text-sm font-medium hover:border-line-strong">
          Open {seatName}
          <ExternalLink size={14} aria-hidden />
        </a>
      </div>
      <form
        className="mt-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (answer.trim()) actions.pasteResult(t.id, answer);
        }}
      >
        <label htmlFor={`ans-${t.id}`} className="mb-1 block text-sm font-medium text-ink">
          Paste the answer
        </label>
        <textarea
          id={`ans-${t.id}`}
          rows={3}
          value={answer}
          onChange={(e) => setAnswer(e.target.value)}
          placeholder={"1. Three AI headlines you missed today. Which one surprised you?\n2. …"}
          className="w-full resize-y rounded-md border border-line bg-raised p-3 text-base placeholder:text-ink-3"
        />
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Button type="submit" variant="primary" disabled={!answer.trim()}>
            Save the answer
          </Button>
          <button
            type="button"
            className="rounded px-1 text-sm text-ink-2 underline-offset-2 hover:underline"
            onClick={() => setAnswer("1. Three AI stories that moved today. Which one surprised you?\n2. Robots, rules and a new model. Your 30-second AI catch-up.\n3. The AI news you need before bed.\n\n## For the team\nCaptions are in, all under 140 characters.")}
          >
            Fill a sample answer
          </button>
        </div>
      </form>
    </Shell>
  );
}

function HandsOnCard({ task: t }: { task: Task }) {
  const { actions } = useStore();
  return (
    <Shell tone="attention" title="Your turn in the Antigravity app">
      <p className="mt-1 text-sm text-ink-2">
        TASK.md and CONTEXT.md are in the task's folder. Work there and commit. Roundtable notices new commits, or press "I'm done".
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button variant="primary" icon={<ExternalLink size={16} />} onClick={() => actions.toast("Prototype: this opens the task's folder in the Antigravity app.")}>
          Open in Antigravity
        </Button>
        <Button icon={<Check size={16} />} onClick={() => actions.handsOnDone(t.id)}>
          I'm done
        </Button>
      </div>
      <p className="mt-2 font-mono text-xs text-ink-3">{t.branch}</p>
    </Shell>
  );
}

function FailedCard({ task: t }: { task: Task }) {
  const { actions } = useStore();
  return (
    <Shell tone="danger" title="This task failed">
      <p className="mt-1 text-sm text-ink-2">{t.failReason}</p>
      <div className="mt-3">
        <Button icon={<RotateCcw size={16} />} onClick={() => actions.retry(t.id)}>
          Retry
        </Button>
      </div>
    </Shell>
  );
}

function TodoCard({ task: t }: { task: Task }) {
  const { state, actions } = useStore();
  const openDeps = t.dependsOn.filter((d) => state.tasks.find((x) => x.id === d)?.state !== "done");
  if (t.chairWillFill)
    return (
      <Shell tone="neutral" icon={<Sparkles size={18} className="text-ink-2" />} title="One line so far. The Chair can fill in the rest.">
        <p className="mt-1 text-sm text-ink-2">It writes a title, details, a seat and a done-when list, then shows them to you before anything runs.</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button variant="primary" icon={<Sparkles size={16} />} onClick={() => actions.toast("Prototype: the Chair's filled-in draft would appear here for you to approve.")}>
            Ask the Chair
          </Button>
          <Button icon={<Play size={16} />} onClick={() => actions.start(t.id)}>
            Start with Claude Code
          </Button>
        </div>
      </Shell>
    );
  if (openDeps.length)
    return (
      <Shell tone="neutral" title={`Queued behind ${openDeps.map((d) => `#${d}`).join(", ")}`}>
        <p className="mt-1 text-sm text-ink-2">It starts by itself once {openDeps.length > 1 ? "those are" : "that one is"} done and {seatMeta[t.seat!].name} is free.</p>
      </Shell>
    );
  if (t.queued)
    return (
      <Shell tone="neutral" title={`Queued for ${seatMeta[t.seat!].name}`}>
        <p className="mt-1 text-sm text-ink-2">It starts by itself as soon as the seat is free. Each seat takes one queued task at a time.</p>
      </Shell>
    );
  return (
    <Shell tone="neutral" title="Ready to start">
      <div className="mt-3">
        <Button variant="primary" icon={<Play size={16} />} onClick={() => actions.start(t.id)}>
          Start
        </Button>
      </div>
    </Shell>
  );
}

function DoneCard({ task: t }: { task: Task }) {
  return (
    <Shell tone="neutral" icon={<Check size={18} className="text-good" />} title={t.pr ? `Merged. PR #${t.pr.number} is in ${"main"}.` : "Done"}>
      <p className="mt-1 text-sm text-ink-2">{t.mergedAt ? `Merged ${t.mergedAt}. The worktree is cleaned up.` : "Nothing left to do here."}</p>
    </Shell>
  );
}
