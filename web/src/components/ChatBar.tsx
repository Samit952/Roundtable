// The chat bar under the workflow, with the Chair's thread above it (A6, A8), A message goes to the Chair,
// who answers with a plan to approve. "@claude …", "@agy …" or "@codex …"
// skips planning: a quick task for that seat.
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type RefObject } from "react";
import { ChevronDown, Crown, SendHorizontal } from "lucide-react";
import { parseChat } from "../../../shared/chat.ts";
import { CHAIR_SEAT_IDS, SEAT_MODELS } from "../../../shared/models.ts";
import { type ChatMessage, type PlanInfo, type SeatId, type TableInfo } from "../../../shared/types.ts";
import { api } from "../api.ts";
import { useCancelPlan, useChat, useSendChat } from "../chairMutations.ts";
import { sendDraft, useTextDraft } from "../lib/drafts.ts";
import { useUsage } from "../lib/hooks.ts";
import { cx, errorText, seatColor, tooLong } from "../lib/meta.ts";
import { seatChoices } from "../lib/seats.ts";
import { navigate, planUrl, tableUrl } from "../router.ts";
import { keys } from "../useTableEvents.ts";
import { Kbd } from "./ui.tsx";

const PLAN_STATUS: Record<PlanInfo["status"], string> = {
  planning: "Planning",
  ready: "Waiting for you",
  approved: "Approved",
  cancelled: "Cancelled",
  failed: "Failed",
};

const mentions: { tag: string; seat: SeatId }[] = [
  { tag: "@claude", seat: "claude" },
  { tag: "@agy", seat: "agy" },
  { tag: "@codex", seat: "codex" },
];

/** The longest message the server takes (server/api/chat.ts). */
const MAX_CHAT = 20_000;

/** As high as its text, up to a few lines. A hidden box has nothing to measure. */
function fitHeight(el: HTMLTextAreaElement): void {
  if (el.clientWidth === 0) return;
  el.style.height = "0px";
  el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
}

/** A message on its way to the server, or null once the thread has it. */
export function notInThread(sent: string, messages: Pick<ChatMessage, "role" | "text">[]): string | null {
  const words = sent.trim();
  return messages.filter((m) => m.role === "user").at(-1)?.text === words ? null : words;
}

export function ChatBar({ table, inputRef }: { table: TableInfo | undefined; inputRef: RefObject<HTMLTextAreaElement | null> }) {
  if (!table) {
    return (
      <div className="shrink-0 border-t border-line px-3 pt-2 pb-3 sm:px-4" aria-busy="true">
        <div className="h-[52px] rounded-lg border border-line bg-raised" />
      </div>
    );
  }
  return <ChatBarReady table={table} inputRef={inputRef} />;
}

/** The Chair's planning model, from its seat's catalog (a typed-in name shows as itself). */
function ModelPicker({ table }: { table: TableInfo }) {
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: (planModel: string) => api.updateTable(table.id, { planModel }),
    onSuccess: (saved) => qc.setQueryData(keys.table(table.id), saved),
  });
  const models = SEAT_MODELS[table.chairSeat].models;
  const value = table.planModel;
  return (
    <label className="flex shrink-0 items-center gap-1 text-xs text-ink-3">
      <span className="hidden sm:inline">Plans with</span>
      <span className="relative">
        <select
          aria-label="Planning model"
          value={value}
          aria-disabled={save.isPending || undefined}
          onChange={(e) => !save.isPending && save.mutate(e.target.value)}
          className="h-7 appearance-none rounded border border-line bg-raised pr-6 pl-2 text-xs text-ink-2"
        >
          {!models.some((m) => m.id === value) && <option value={value}>{value}</option>}
          {models.map((m) => (
            <option key={m.id} value={m.id} title={m.note}>
              {m.label}
            </option>
          ))}
        </select>
        <ChevronDown size={12} className="pointer-events-none absolute top-2 right-1.5" aria-hidden="true" />
      </span>
      {save.error && (
        <span className="text-danger" role="alert">
          {errorText(save.error)}
        </span>
      )}
    </label>
  );
}

function ChatBarReady({ table, inputRef }: { table: TableInfo; inputRef: RefObject<HTMLTextAreaElement | null> }) {
  const chat = useChat(table.id);
  const cancel = useCancelPlan(table.id);
  const send = useSendChat(table);
  // What you typed follows the table: it stays when the page around it is drawn anew.
  const key = `chat:${table.id}`;
  const { text, sending, error, set: setText } = useTextDraft(key);
  const [wrong, setWrong] = useState<string | null>(null);
  const tooMuch = tooLong(text, MAX_CHAT);
  const problem = tooMuch ?? wrong ?? error;
  const [threadOpen, setThreadOpen] = useState(false);
  const threadBox = useRef<HTMLDivElement>(null);
  const messages = chat.data?.messages ?? [];
  const plans = new Map((chat.data?.plans ?? []).map((p) => [p.id, p]));
  const planning = (chat.data?.plans ?? []).filter((p) => p.status === "planning");
  // Not their sum: an answer takes the place of a plan that is being made.
  const newest = `${messages.length}/${planning.length}`;
  const onItsWay = send.isPending ? notInThread(send.variables, messages) : null;

  useEffect(() => {
    if (threadBox.current) threadBox.current.scrollTop = threadBox.current.scrollHeight;
  }, [newest, onItsWay, threadOpen]);

  // Grow the box with its text, up to a few lines. A new width wraps the lines
  // differently, and a box that comes back into view has no size of its own yet.
  useEffect(() => {
    if (inputRef.current) fitHeight(inputRef.current);
  }, [text, inputRef]);
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    let width = el.clientWidth;
    const watch = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      fitHeight(el);
    });
    watch.observe(el);
    return () => watch.disconnect();
  }, [inputRef]);

  const submit = () => {
    if (sending || tooMuch || !text.trim()) return; // Enter works even while the button is off
    const parsed = parseChat(text);
    if (!parsed.ok) {
      setWrong(parsed.error);
      return;
    }
    setWrong(null);
    setThreadOpen(true);
    // The message shows in the thread at once; the words come back if it's refused.
    void sendDraft(key, text, (words) => send.mutateAsync(words), { emptyFirst: true });
  };

  const here = new Set(seatChoices(table, useUsage()).map((s) => s.seat));
  const showMentions = /(^|\s)@\w*$/.test(text);
  const last = messages.at(-1);
  const shown = new Set<number>();

  return (
    <div className="shrink-0 border-t border-line bg-bg/80 px-3 pt-2 pb-3 backdrop-blur sm:px-4" data-tour="chat">
      <div className="mb-2 flex items-center gap-2">
        <button
          type="button"
          aria-expanded={threadOpen}
          aria-controls="chair-thread"
          onClick={() => setThreadOpen((o) => !o)}
          className="flex min-w-0 flex-1 items-center gap-2 rounded px-1 py-1 text-left text-xs text-ink-3 hover:text-ink-2"
        >
          <ChevronDown size={14} className={cx("shrink-0 transition-transform", !threadOpen && "-rotate-90")} aria-hidden="true" />
          <span className="shrink-0 font-medium text-ink-2">Chair thread</span>
          {!threadOpen && <span dir="auto" className="truncate">{planning.length > 0 ? "Planning…" : last ? last.text : "Tell the Chair what you want done"}</span>}
        </button>
        {(CHAIR_SEAT_IDS as readonly SeatId[]).includes(table.chairSeat) && <ModelPicker table={table} />}
      </div>

      {threadOpen && (
        <div id="chair-thread" ref={threadBox} className="scroll-quiet anim-fade-up mb-2 max-h-[min(14rem,max(3rem,100dvh-17rem))] space-y-2 overflow-y-auto rounded-lg border border-line bg-surface p-3" aria-live="polite">
          {chat.error && !chat.data ? (
            <p className="text-sm text-danger" role="alert">
              {errorText(chat.error)}
            </p>
          ) : messages.length === 0 && planning.length === 0 && onItsWay === null ? (
            <p className="text-sm text-ink-3">Tell the Chair what you want done. It answers with a plan of tasks, and nothing starts until you approve it.</p>
          ) : (
            messages.map((m) => {
              // The Chair's first answer about a plan carries the plan's state and the way to it.
              const plan = m.role === "chair" && m.planId !== null && !shown.has(m.planId) ? plans.get(m.planId) : undefined;
              if (plan?.draft) shown.add(plan.id);
              return <Message key={m.id} message={m} plan={plan?.draft ? plan : undefined} table={table} />;
            })
          )}
          {onItsWay !== null && (
            <div className="flex justify-end opacity-60" aria-busy="true">
              <span dir="auto" className="block max-w-[85%] rounded-lg bg-raised px-3 py-2 text-sm whitespace-pre-wrap text-ink [overflow-wrap:anywhere]">
                {onItsWay}
              </span>
            </div>
          )}
          {planning.map((p) => (
            <p key={p.id} className="flex items-center gap-2 text-xs text-ink-3">
              <span className="anim-spin inline-block size-3 rounded-full border-2 border-line-strong border-t-ink" aria-hidden="true" />
              {p.kind === "goal" ? "The Chair is planning" : "The Chair is filling in the details"}
              <button type="button" className="rounded px-1 text-xs font-medium text-ink-2 underline underline-offset-2 hover:text-ink" disabled={cancel.isPending} onClick={() => cancel.mutate(p.id)}>
                Cancel
              </button>
            </p>
          ))}
        </div>
      )}

      {showMentions && (
        <div className="mb-2 flex flex-wrap gap-1.5" aria-label="Send straight to a seat">
          {mentions.filter((m) => here.has(m.seat)).map((m) => (
            <button
              key={m.tag}
              type="button"
              onClick={() => {
                setText(text.replace(/@\w*$/, `${m.tag} `));
                inputRef.current?.focus();
              }}
              className="inline-flex items-center gap-1.5 rounded-full border border-line bg-raised px-2.5 py-1 text-xs hover:border-line-strong"
            >
              <span className="size-1.5 rounded-full" style={{ background: seatColor(m.seat) }} aria-hidden="true" />
              {m.tag}
            </button>
          ))}
        </div>
      )}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        noValidate
        className="flex items-end gap-2 rounded-lg border border-line bg-raised p-1.5 pl-3 shadow-[var(--shadow)] focus-within:border-line-strong focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ring"
      >
        <label htmlFor="chat-input" className="visually-hidden">
          Ask the Chair, or start with @claude, @agy or @codex to send to one seat
        </label>
        <textarea
          id="chat-input"
          ref={inputRef}
          rows={1}
          value={text}
          aria-invalid={problem ? "true" : undefined}
          aria-describedby={problem ? "chat-problem" : undefined}
          onChange={(e) => {
            setText(e.target.value);
            setWrong(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submit();
            }
            if (e.key === "Escape") e.currentTarget.blur();
          }}
          placeholder="Ask the Chair, or @claude @agy …"
          className="max-h-36 min-w-0 flex-1 resize-none bg-transparent py-2 text-base text-ink outline-none placeholder:text-ink-3 focus-visible:outline-none"
        />
        <span className="mb-2.5 hidden sm:inline">
          <Kbd>/</Kbd>
        </span>
        <button
          type="submit"
          disabled={!text.trim() || sending || tooMuch !== null}
          aria-busy={sending ? "true" : undefined}
          aria-label="Send"
          className="grid size-9 shrink-0 place-items-center rounded-md bg-invert text-invert-ink transition-opacity disabled:opacity-30"
        >
          <SendHorizontal size={17} />
        </button>
      </form>
      {problem && (
        <p id="chat-problem" className="mt-1.5 text-xs text-danger" role="alert">
          {problem}
        </p>
      )}
    </div>
  );
}

function Message({ message: m, plan, table }: { message: ChatMessage; plan: PlanInfo | undefined; table: TableInfo }) {
  const isChair = m.role === "chair";
  return (
    <div className={cx("flex", isChair ? "justify-start" : "justify-end")}>
      <div className={cx("max-w-[85%] rounded-lg px-3 py-2 text-sm whitespace-pre-wrap [overflow-wrap:anywhere]", isChair ? "border border-line text-ink-2" : "bg-raised text-ink")}>
        {isChair && (
          <span className="mb-0.5 flex items-center gap-1 text-xs font-medium" style={{ color: "var(--seat-chair-text)" }}>
            <Crown size={12} aria-hidden="true" /> Chair
          </span>
        )}
        <span dir="auto" className="block">
          {m.text}
        </span>
        {plan && (
          <span className="mt-1 flex flex-wrap items-center gap-2 whitespace-normal">
            <span className="text-xs text-ink-3">{PLAN_STATUS[plan.status]}</span>
            <button type="button" onClick={() => navigate(planUrl(table.id, plan.id))} className="text-xs font-medium text-ink underline underline-offset-2">
              {plan.status === "ready" ? "Review the plan" : "See the plan"}
            </button>
          </span>
        )}
        {isChair && m.taskId !== null && (
          <button type="button" onClick={() => navigate(tableUrl(table.id, m.taskId))} className="mt-1 block text-xs font-medium text-ink underline underline-offset-2">
            Open #{m.taskId}
          </button>
        )}
      </div>
    </div>
  );
}
