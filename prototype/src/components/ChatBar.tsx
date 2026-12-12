import { useEffect, useRef, useState } from "react";
import { ChevronDown, Crown, SendHorizontal } from "lucide-react";
import { useStore } from "../state/store";
import { cx, seatMeta } from "../lib/meta";
import type { SeatId } from "../types";
import { Kbd } from "./ui";

const mentions: { tag: string; seat: SeatId }[] = [
  { tag: "@claude", seat: "claude" },
  { tag: "@agy", seat: "agy" },
  { tag: "@gemini", seat: "gemini-app" },
  { tag: "@chatgpt", seat: "chatgpt" },
];

export function ChatBar({ inputRef }: { inputRef: React.RefObject<HTMLTextAreaElement | null> }) {
  const { state, actions } = useStore();
  const [text, setText] = useState("");
  const [threadOpen, setThreadOpen] = useState(false);
  const threadBox = useRef<HTMLDivElement>(null);
  const planning = state.plans.some((p) => p.status === "planning");

  useEffect(() => {
    if (threadBox.current) threadBox.current.scrollTop = threadBox.current.scrollHeight;
  }, [state.chat.length, threadOpen]);

  // Grow the box with its text, up to a few lines.
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
  }, [text, inputRef]);

  const send = () => {
    if (!text.trim()) return;
    actions.sendChat(text);
    setText("");
    setThreadOpen(true);
  };

  const showMentions = /(^|\s)@\w*$/.test(text);
  const last = state.chat.at(-1);

  return (
    <div className="shrink-0 border-t border-line bg-bg/80 px-3 pt-2 pb-3 backdrop-blur sm:px-4">
      <div className="mb-2 flex items-center gap-2">
        <button
          type="button"
          aria-expanded={threadOpen}
          aria-controls="chair-thread"
          onClick={() => setThreadOpen((o) => !o)}
          className="flex min-w-0 flex-1 items-center gap-2 rounded px-1 py-1 text-left text-xs text-ink-3 hover:text-ink-2"
        >
          <ChevronDown size={14} className={cx("shrink-0 transition-transform", !threadOpen && "-rotate-90")} aria-hidden />
          <span className="shrink-0 font-medium text-ink-2">Chair thread</span>
          {!threadOpen && last && <span className="truncate">{planning ? "Planning…" : last.text}</span>}
        </button>
        <label className="flex shrink-0 items-center gap-1 text-xs text-ink-3">
          <span className="hidden sm:inline">Plans with</span>
          <span className="relative">
            <select
              aria-label="Planning model"
              value={state.settings.planModel}
              onChange={(e) => actions.setSettings({ planModel: e.target.value as "Haiku" })}
              className="h-7 appearance-none rounded border border-line bg-raised pr-6 pl-2 text-xs text-ink-2"
            >
              <option>Haiku</option>
              <option>Sonnet</option>
              <option>Opus</option>
            </select>
            <ChevronDown size={12} className="pointer-events-none absolute top-2 right-1.5" aria-hidden />
          </span>
        </label>
      </div>

      {threadOpen && (
        <div id="chair-thread" ref={threadBox} className="scroll-quiet anim-fade-up mb-2 max-h-56 space-y-2 overflow-y-auto rounded-lg border border-line bg-surface p-3">
          {state.chat.map((m) => (
            <div key={m.id} className={cx("flex", m.from === "you" ? "justify-end" : "justify-start")}>
              {m.from === "system" ? (
                <p className="w-full text-center text-xs text-ink-3">{m.text}</p>
              ) : (
                <div className={cx("max-w-[85%] rounded-lg px-3 py-2 text-sm", m.from === "you" ? "bg-raised text-ink" : "border border-line text-ink-2")}>
                  {m.from === "chair" && (
                    <span className="mb-0.5 flex items-center gap-1 text-xs font-medium" style={{ color: "var(--seat-chair)" }}>
                      <Crown size={12} aria-hidden /> Chair
                    </span>
                  )}
                  {m.text}
                  {m.from === "chair" && m.planId && (
                    <button type="button" onClick={() => actions.showPlan(m.planId!)} className="mt-1 block text-xs font-medium text-ink underline underline-offset-2">
                      Show the plan
                    </button>
                  )}
                </div>
              )}
            </div>
          ))}
          {planning && (
            <p className="flex items-center gap-2 text-xs text-ink-3">
              <span className="anim-spin inline-block size-3 rounded-full border-2 border-line-strong border-t-ink" aria-hidden />
              The Chair is planning
            </p>
          )}
        </div>
      )}

      {showMentions && (
        <div className="mb-2 flex flex-wrap gap-1.5" aria-label="Send straight to a seat">
          {mentions.map((m) => (
            <button
              key={m.tag}
              type="button"
              onClick={() => {
                setText((v) => v.replace(/@\w*$/, `${m.tag} `));
                inputRef.current?.focus();
              }}
              className="inline-flex items-center gap-1.5 rounded-full border border-line bg-raised px-2.5 py-1 text-xs hover:border-line-strong"
            >
              <span className="size-1.5 rounded-full" style={{ background: seatMeta[m.seat].color }} aria-hidden />
              {m.tag}
            </button>
          ))}
        </div>
      )}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
        className="flex items-end gap-2 rounded-lg border border-line bg-raised p-1.5 pl-3 shadow-[var(--shadow)] focus-within:border-line-strong focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ring"
      >
        <label htmlFor="chat-input" className="sr-only">
          Ask the Chair, or start with @claude, @agy, @gemini or @chatgpt to send to one seat
        </label>
        <textarea
          id="chat-input"
          ref={inputRef}
          rows={1}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              send();
            }
            if (e.key === "Escape") (e.target as HTMLTextAreaElement).blur();
          }}
          placeholder="Ask the Chair, or @claude @agy …"
          className="max-h-36 flex-1 resize-none bg-transparent py-2 text-base text-ink outline-none placeholder:text-ink-3 focus-visible:outline-none"
        />
        <span className="mb-2.5 hidden sm:inline">
          <Kbd>/</Kbd>
        </span>
        <button
          type="submit"
          disabled={!text.trim()}
          aria-label="Send"
          className="grid size-9 shrink-0 place-items-center rounded-md bg-invert text-invert-ink transition-opacity disabled:opacity-30"
        >
          <SendHorizontal size={17} />
        </button>
      </form>
    </div>
  );
}
