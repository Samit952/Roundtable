// The chat bar under the workflow, with the Chair's thread above it (A6, A8).
// A message goes to the Chair, who answers with a plan to approve. "@claude …",
// "@agy …", "@gemini …" or "@chatgpt …" skips planning: a quick task for that seat.
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { parseChat } from "../../../shared/chat.ts";
import { PLAN_MODELS, SEAT_INFO, type ChatMessage, type PlanInfo, type PlanModel, type TableInfo } from "../../../shared/types.ts";
import { api } from "../api.ts";
import { useCancelPlan, useChat, useSendChat } from "../chairMutations.ts";
import { navigate, planUrl, tableUrl } from "../router.ts";
import { keys } from "../useTableEvents.ts";

const MODEL_NAMES: Record<PlanModel, string> = { haiku: "Haiku", sonnet: "Sonnet", opus: "Opus" };

const PLAN_STATUS: Record<PlanInfo["status"], string> = {
  planning: "Planning",
  ready: "Waiting for you",
  approved: "Approved",
  cancelled: "Cancelled",
  failed: "Failed",
};

export function ChatBar({ table }: { table: TableInfo | undefined }) {
  if (!table) {
    return (
      <form className="chatbar" aria-busy="true" onSubmit={(e) => e.preventDefault()}>
        <div className="chatbar__row">
          <input className="input" type="text" aria-label="Ask the Chair" disabled />
          <button type="submit" className="btn" disabled>
            Send
          </button>
        </div>
      </form>
    );
  }
  return (
    <div className="chair-area">
      <Thread table={table} />
      <ChatBarReady table={table} />
    </div>
  );
}

function ModelPicker({ table }: { table: TableInfo }) {
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: (planModel: PlanModel) => api.updateTable(table.id, { planModel }),
    onSuccess: (saved) => qc.setQueryData(keys.table(table.id), saved),
  });
  const value = (PLAN_MODELS as readonly string[]).includes(table.planModel) ? table.planModel : "haiku";
  return (
    <span className="thread__model">
      <label htmlFor="plan-model">Plans with</label>
      <select
        id="plan-model"
        className="input select thread__select"
        value={value}
        disabled={save.isPending}
        onChange={(e) => save.mutate(e.target.value as PlanModel)}
      >
        {PLAN_MODELS.map((m) => (
          <option key={m} value={m}>
            {MODEL_NAMES[m]}
          </option>
        ))}
      </select>
      {save.error && (
        <span className="inline-error" role="alert">
          {save.error.message}
        </span>
      )}
    </span>
  );
}

function Thread({ table }: { table: TableInfo }) {
  const chat = useChat(table.id);
  const cancel = useCancelPlan(table.id);
  const listRef = useRef<HTMLOListElement>(null);
  const messages = chat.data?.messages ?? [];
  const plans = new Map((chat.data?.plans ?? []).map((p) => [p.id, p]));
  const planning = (chat.data?.plans ?? []).filter((p) => p.status === "planning");
  const shown = new Set<number>();

  // New messages scroll into view.
  const count = messages.length + planning.length;
  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [count]);

  return (
    <section className="thread" aria-labelledby="thread-head">
      <div className="thread__head">
        <h3 id="thread-head">Chair</h3>
        <span className="thread__who">{SEAT_INFO[table.chairSeat].name}</span>
        {table.chairSeat === "claude" && <ModelPicker table={table} />}
      </div>
      {chat.error ? (
        <p className="inline-error" role="alert">
          {chat.error.message}
        </p>
      ) : messages.length === 0 && planning.length === 0 ? (
        <p className="thread__empty">Tell the Chair what you want done. It answers with a plan of tasks, and nothing starts until you approve it.</p>
      ) : (
        <ol ref={listRef} className="thread__list" aria-live="polite" tabIndex={0} aria-label="Messages with the Chair">
          {messages.map((m) => {
            // The Chair's first answer about a plan carries the plan's state and the way to it.
            const plan = m.role === "chair" && m.planId !== null && !shown.has(m.planId) ? plans.get(m.planId) : undefined;
            if (plan?.draft) shown.add(plan.id);
            return <Message key={m.id} message={m} plan={plan?.draft ? plan : undefined} table={table} />;
          })}
          {planning.map((p) => (
            <li key={`planning-${p.id}`} className="msg msg--chair msg--planning">
              <span className="msg__who">Chair</span>
              <span className="msg__text">
                <span className="msg__pulse">{p.kind === "goal" ? "Planning" : "Filling in the details"}</span>
                <button type="button" className="btn btn--text btn--small" disabled={cancel.isPending} onClick={() => cancel.mutate(p.id)}>
                  Cancel
                </button>
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function Message({ message, plan, table }: { message: ChatMessage; plan: PlanInfo | undefined; table: TableInfo }) {
  const isChair = message.role === "chair";
  return (
    <li className={isChair ? "msg msg--chair" : "msg msg--user"}>
      <span className="msg__who">{isChair ? "Chair" : "You"}</span>
      <span className="msg__text">
        {message.text}
        {plan && (
          <span className="msg__plan">
            <span className="state-chip" data-plan={plan.status}>
              {PLAN_STATUS[plan.status]}
            </span>
            <button type="button" className="link-btn" onClick={() => navigate(planUrl(table.id, plan.id))}>
              {plan.status === "ready" ? "Review the plan" : "See the plan"}
            </button>
          </span>
        )}
        {message.taskId !== null && isChair && (
          <button type="button" className="link-btn msg__task" onClick={() => navigate(tableUrl(table.id, message.taskId))}>
            Open #{message.taskId}
          </button>
        )}
      </span>
    </li>
  );
}

function ChatBarReady({ table }: { table: TableInfo }) {
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const send = useSendChat(table);

  function submit(e: FormEvent) {
    e.preventDefault();
    const parsed = parseChat(text);
    if (!parsed.ok) {
      setProblem(parsed.error);
      return;
    }
    const typed = text;
    setText(""); // the message shows in the thread at once
    setProblem(null);
    send.mutate(typed, {
      onError: (err) => {
        setText(typed); // give the words back
        setProblem(err.message);
      },
    });
  }

  const help = problem ?? "Enter sends it to the Chair. Start with @claude, @agy, @gemini or @chatgpt to skip planning.";
  return (
    <form className="chatbar" onSubmit={submit} noValidate>
      <label htmlFor="chatbar-input" className="visually-hidden">
        Ask the Chair, or start with @seat
      </label>
      <div className="chatbar__row">
        <input
          id="chatbar-input"
          className="input"
          type="text"
          autoComplete="off"
          maxLength={20_000}
          placeholder="Ask the Chair, or @claude @agy @gemini …"
          value={text}
          aria-invalid={problem ? "true" : undefined}
          aria-describedby="chatbar-help"
          onChange={(e) => {
            setText(e.target.value);
            setProblem(null);
          }}
        />
        <button type="submit" className="btn btn--primary" disabled={send.isPending} aria-busy={send.isPending ? "true" : undefined}>
          Send
        </button>
      </div>
      <p id="chatbar-help" className={problem ? "chatbar__help inline-error" : "chatbar__help"} role={problem ? "alert" : "status"}>
        {help}
      </p>
    </form>
  );
}
