// The whole prototype runs on this one reducer. There is no server: every
// "run", "check" and "Chair answer" is faked with timers below.
// In the real app these actions become API calls (PLAN.md A15).
//
// THE SEAM: this file is the only one that imports data/fixtures.ts. Components
// only see `useStore()` ({ state, actions }) and `useDerived()`. To plug in the
// real server, replace this file with one that fills the same State from the
// API and turns each action into an API call; the components stay as they are.

import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, type ReactNode } from "react";
import * as fx from "../data/fixtures";
import { clockNow, seatMeta } from "../lib/meta";
import type { Alert, ChatMessage, LogLine, Note, Plan, Seat, SeatId, Table, Task } from "../types";

export type View = { kind: "task"; id: number } | { kind: "plan"; id: number };

export type Settings = {
  checker: "chair" | "me";
  maxRounds: number;
  limitRule: "ask" | "move" | "wait";
  alertLevels: number[];
  stopAt: number;
  planModel: "Haiku" | "Sonnet" | "Opus";
};

export type Toast = { id: number; text: string; tone?: "good" | "neutral" | "attention" };

type State = {
  table: Table;
  otherTables: string[];
  seats: Seat[];
  tasks: Task[];
  notes: Note[];
  alerts: Alert[];
  chat: ChatMessage[];
  plans: Plan[];
  view: View;
  settings: Settings;
  toasts: Toast[];
  scriptPos: Record<number, number>;
};

const initial: State = {
  table: fx.table,
  otherTables: fx.otherTables,
  seats: fx.seats,
  tasks: fx.tasks,
  notes: fx.notes,
  alerts: fx.alerts,
  chat: fx.chat,
  plans: [],
  view: { kind: "task", id: 15 },
  settings: { checker: "chair", maxRounds: 3, limitRule: "ask", alertLevels: [75, 90], stopAt: 90, planModel: "Haiku" },
  toasts: [],
  scriptPos: {},
};

type Action =
  | { type: "view"; view: View }
  | { type: "patchTask"; id: number; patch: Partial<Task>; log?: Omit<LogLine, "t"> }
  | { type: "addTask"; task: Task }
  | { type: "patchSeat"; id: SeatId; patch: Partial<Seat> }
  | { type: "addNote"; note: Note }
  | { type: "removeNote"; id: number }
  | { type: "dismissAlert"; id: string }
  | { type: "chat"; msg: ChatMessage }
  | { type: "removeChat"; id: number }
  | { type: "plan"; plan: Plan }
  | { type: "settings"; patch: Partial<Settings> }
  | { type: "toast"; toast: Toast }
  | { type: "untoast"; id: number }
  | { type: "scriptStep"; id: number }
  | { type: "setScript"; id: number; pos: number };

function reducer(s: State, a: Action): State {
  switch (a.type) {
    case "view":
      return { ...s, view: a.view };
    case "patchTask":
      return {
        ...s,
        tasks: s.tasks.map((t) =>
          t.id === a.id
            ? { ...t, ...a.patch, updated: "now", log: a.log ? [...(a.patch.log ?? t.log), { t: clockNow(), ...a.log }] : (a.patch.log ?? t.log) }
            : t,
        ),
      };
    case "addTask":
      return { ...s, tasks: [a.task, ...s.tasks] };
    case "patchSeat":
      return { ...s, seats: s.seats.map((x) => (x.id === a.id ? { ...x, ...a.patch } : x)) };
    case "addNote":
      return { ...s, notes: [a.note, ...s.notes] };
    case "removeNote":
      return { ...s, notes: s.notes.filter((n) => n.id !== a.id) };
    case "dismissAlert":
      return { ...s, alerts: s.alerts.filter((x) => x.id !== a.id) };
    case "chat":
      return { ...s, chat: [...s.chat, a.msg].slice(-60) };
    case "removeChat":
      return { ...s, chat: s.chat.filter((m) => m.id !== a.id) };
    case "plan":
      return { ...s, plans: [...s.plans.filter((p) => p.id !== a.plan.id), a.plan] };
    case "settings":
      return { ...s, settings: { ...s.settings, ...a.patch } };
    case "toast":
      return { ...s, toasts: [...s.toasts.slice(-2), a.toast] };
    case "untoast":
      return { ...s, toasts: s.toasts.filter((t) => t.id !== a.id) };
    case "scriptStep":
      return { ...s, scriptPos: { ...s.scriptPos, [a.id]: (s.scriptPos[a.id] ?? 0) + 1 } };
    case "setScript":
      return { ...s, scriptPos: { ...s.scriptPos, [a.id]: a.pos } };
  }
}

let nextId = 100;
const uid = () => ++nextId;

function useStoreValue() {
  const [state, dispatch] = useReducer(reducer, initial);
  const ref = useRef(state);
  ref.current = state;
  const timers = useRef<number[]>([]);
  const later = useCallback((ms: number, fn: () => void) => {
    timers.current.push(window.setTimeout(fn, ms));
  }, []);
  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  const task = (id: number) => ref.current.tasks.find((t) => t.id === id);

  const actions = useMemo(() => {
    const toast = (text: string, tone: Toast["tone"] = "neutral") => {
      const id = uid();
      dispatch({ type: "toast", toast: { id, text, tone } });
      later(3800, () => dispatch({ type: "untoast", id }));
    };
    const patch = (id: number, p: Partial<Task>, log?: Omit<LogLine, "t">) => dispatch({ type: "patchTask", id, patch: p, log });

    const startRun = (id: number) => {
      const t = task(id);
      if (!t || !t.seat) return;
      const seat = ref.current.seats.find((x) => x.id === t.seat)!;
      const round = Math.max(1, t.round || 1);
      if (seat.mode === "handoff") {
        patch(id, { state: "working", round, queued: false, branch: undefined, handoffPrompt: t.handoffPrompt ?? defaultHandoff(t) }, { kind: "info", text: `Handoff ready. Copy the prompt into the ${seat.name}.` });
      } else if (seat.mode === "hands-on") {
        patch(id, { state: "working", round, queued: false, branch: t.branch ?? branchFor(t) }, { kind: "info", text: "Wrote TASK.md and CONTEXT.md. Open the folder in the Antigravity app." });
      } else {
        patch(id, { state: "working", round, queued: false, branch: t.branch ?? branchFor(t) }, { kind: "info", text: `Run ${round} started in worktree task-${id}` });
      }
    };

    /** The fake check loop: command, then the Chair's verdict. */
    const runCheck = (id: number, passes: boolean) => {
      const t = task(id);
      if (!t) return;
      patch(id, { state: "checking" }, { kind: "check", text: t.seat && fx.seats.find((s) => s.id === t.seat)?.mode === "handoff" ? "Chat answer: skipping the check command" : "npm.cmd run check" });
      later(2600, () => {
        const cur = task(id);
        if (!cur || cur.state !== "checking") return;
        const round = cur.round;
        const check = {
          round,
          at: clockNow().slice(0, 5),
          command: { ok: true, summary: "Typecheck, lint and tests passed" },
          chair: passes ? { pass: true, problems: [] } : { pass: false, problems: ["One done-when item isn't met yet"], feedback: "Finish the last item." },
        };
        if (!passes) {
          patch(id, { state: "needs_you", checks: [...cur.checks, check] }, { kind: "warn", text: "Chair: not a pass. Waiting for you." });
          toast(`${cur.title} needs you`, "attention");
          return;
        }
        const isHandoff = cur.seat && fx.seats.find((s) => s.id === cur.seat)?.mode === "handoff";
        if (isHandoff) {
          patch(id, { state: "review", checks: [...cur.checks, check] }, { kind: "check", text: "Chair: pass. No code changed, so there's no PR. Mark it done when you're happy." });
        } else {
          const n = 48 + ref.current.tasks.filter((x) => x.pr).length;
          patch(
            id,
            { state: "review", checks: [...cur.checks, check], pr: { number: n, url: `https://github.com/${fx.table.repo}/pull/${n}`, files: cur.diff?.length ?? 2, additions: 41, deletions: 9 } },
            { kind: "info", text: `Chair: pass. Pushed ${cur.branch} and opened PR #${n}.` },
          );
          toast(`PR #${n} is ready to merge`, "good");
        }
      });
    };

    return {
      toast,
      runCheck,
      select: (id: number) => dispatch({ type: "view", view: { kind: "task", id } }),
      showPlan: (id: number) => dispatch({ type: "view", view: { kind: "plan", id } }),

      createTask(input: { text: string; title?: string; details?: string; seat?: SeatId | null; acceptance?: string[] }) {
        const id = Math.max(...ref.current.tasks.map((t) => t.id)) + 1;
        const title = input.title?.trim() || fx.titleFrom(input.text);
        const t: Task = {
          id,
          title,
          details: input.details?.trim() || (input.title ? input.text : ""),
          seat: input.seat ?? null,
          state: "todo",
          acceptance: input.acceptance ?? [],
          round: 0,
          maxRounds: ref.current.settings.maxRounds,
          dependsOn: [],
          chairWillFill: !input.seat && !input.details?.trim(),
          checker: ref.current.settings.checker,
          checks: [],
          updated: "now",
          log: [],
        };
        dispatch({ type: "addTask", task: t });
        dispatch({ type: "view", view: { kind: "task", id } });
        toast(`Added task ${id}`);
        return id;
      },

      start(id: number) {
        const t = task(id);
        if (!t) return;
        if (!t.seat) {
          patch(id, { seat: "claude", chairWillFill: false });
        }
        const seat = ref.current.seats.find((x) => x.id === (t.seat ?? "claude"))!;
        if (seat.outUntil) {
          patch(id, { state: "waiting_for_limit" }, { kind: "warn", text: `${seat.name} is out of usage until it resets (${seat.outUntil}).` });
          return;
        }
        later(10, () => startRun(id));
      },

      stop(id: number) {
        patch(id, { state: "failed", failReason: "You stopped the run." }, { kind: "error", text: "Stopped by you. Process tree killed." });
      },

      retry(id: number) {
        patch(id, { state: "todo", failReason: undefined }, { kind: "info", text: "Moved back to To do." });
      },

      /** Limit card: hand the task to another seat. */
      moveToSeat(id: number, seat: SeatId) {
        const s = ref.current.seats.find((x) => x.id === seat)!;
        patch(id, { seat, limitChoice: undefined, state: "todo", whyThisSeat: `Moved from the Antigravity CLI while it's out of usage.` }, { kind: "info", text: `Moved to ${s.name}.` });
        toast(`Moved to ${s.name}`);
        later(700, () => startRun(id));
      },

      waitForLimit(id: number) {
        const t = task(id);
        const seat = ref.current.seats.find((x) => x.id === t?.seat);
        patch(id, { limitChoice: "wait" }, { kind: "info", text: `Waiting. Starts by itself when ${seat?.name} resets (${seat?.outUntil}).` });
        toast("It'll start by itself when the limit resets");
      },

      approve(id: number) {
        const t = task(id);
        if (!t) return;
        const n = 48 + ref.current.tasks.filter((x) => x.pr).length;
        const last = t.checks.at(-1);
        patch(
          id,
          { state: "review", pr: { number: n, url: `https://github.com/${fx.table.repo}/pull/${n}`, files: t.diff?.length ?? 2, additions: 17, deletions: 13 } },
          { kind: "info", text: `You approved round ${last?.round ?? t.round}. Pushed ${t.branch} and opened PR #${n}.` },
        );
        toast(`Approved. PR #${n} is open on GitHub`, "good");
      },

      feedback(id: number, text: string) {
        const t = task(id);
        if (!t) return;
        const round = t.round + 1;
        patch(id, { state: "working", round, pr: t.state === "review" ? t.pr : t.pr }, { kind: "info", text: `Round ${round}: resumed the same session with your feedback: "${text}"` });
        dispatch({ type: "setScript", id, pos: fx.liveLogScript.length + 1 }); // this round is scripted below, not by the runner
        toast(`Sent to ${seatMeta[t.seat ?? "claude"].name}. Round ${round} started`);
        later(5200, () => {
          const cur = task(id);
          if (cur?.state === "working" && cur.round === round) {
            patch(id, {}, { kind: "seat", text: "Done. Darkened the tag background one step (4.8:1 now)." });
            later(1200, () => runCheck(id, true));
          }
        });
      },

      pasteResult(id: number, text: string) {
        const t = task(id);
        if (!t) return;
        patch(id, {}, { kind: "info", text: `You pasted the answer (${text.length} characters). Saved to .roundtable/results and as a note.` });
        dispatch({ type: "addNote", note: { id: uid(), at: "now", seat: t.seat ?? "you", taskId: id, text: text.split("\n").slice(0, 3).join(" ").slice(0, 180) } });
        later(400, () => runCheck(id, true));
      },

      handsOnDone(id: number) {
        patch(id, {}, { kind: "info", text: "You said you're done. Committed leftovers as rt(agy-app)." });
        later(400, () => runCheck(id, true));
      },

      markDone(id: number) {
        patch(id, { state: "done", mergedAt: "now" }, { kind: "info", text: "Moved to Done." });
      },

      /** In the real app Roundtable notices the merge by polling GitHub. Here we pretend. */
      pretendMerged(id: number) {
        const t = task(id);
        if (!t?.pr) return;
        toast(`Prototype: this opens PR #${t.pr.number} on GitHub. Pretending you merged it.`);
        later(2400, () => {
          patch(id, { state: "done", mergedAt: "just now" }, { kind: "info", text: `PR #${t.pr!.number} merged on GitHub. Worktree removed.` });
          toast(`PR #${t.pr!.number} merged. Task ${id} is done`, "good");
        });
      },

      hitLimit(seat: SeatId, until: string) {
        dispatch({ type: "patchSeat", id: seat, patch: { outUntil: until } });
        toast(`${seatMeta[seat].name} marked out until ${until}. The Chair won't give it work.`);
      },
      clearLimit(seat: SeatId) {
        dispatch({ type: "patchSeat", id: seat, patch: { outUntil: null, windows: ref.current.seats.find((s) => s.id === seat)?.windows?.map((w) => (w.label === "5-hour" ? { ...w, usedPct: 0 } : w)) } });
        toast(`${seatMeta[seat].name} is back`);
        // tasks waiting for this seat start by themselves
        ref.current.tasks.filter((t) => t.seat === seat && t.state === "waiting_for_limit").forEach((t) => later(500, () => startRun(t.id)));
      },
      toggleSeat(seat: SeatId) {
        const s = ref.current.seats.find((x) => x.id === seat)!;
        dispatch({ type: "patchSeat", id: seat, patch: { enabled: !s.enabled } });
      },

      addNote(text: string) {
        dispatch({ type: "addNote", note: { id: uid(), at: "now", seat: "you", text } });
      },
      removeNote: (id: number) => dispatch({ type: "removeNote", id }),
      dismissAlert: (id: string) => dispatch({ type: "dismissAlert", id }),
      setSettings: (p: Partial<Settings>) => dispatch({ type: "settings", patch: p }),

      sendChat(raw: string) {
        const text = raw.trim();
        if (!text) return;
        dispatch({ type: "chat", msg: { id: uid(), from: "you", text, at: clockNow().slice(0, 5) } });
        const m = text.match(/^@(claude|agy-app|agy|gemini|chatgpt)\b\s*(.*)$/i);
        if (m) {
          const map: Record<string, SeatId> = { claude: "claude", agy: "agy", "agy-app": "agy-app", gemini: "gemini-app", chatgpt: "chatgpt" };
          const seat = map[m[1].toLowerCase()];
          const body = m[2] || "Quick task";
          const id = Math.max(...ref.current.tasks.map((t) => t.id)) + 1;
          dispatch({
            type: "addTask",
            task: { id, title: fx.titleFrom(body), details: body, seat, state: "todo", queued: true, acceptance: [], round: 0, maxRounds: ref.current.settings.maxRounds, dependsOn: [], checker: ref.current.settings.checker, checks: [], updated: "now", log: [] },
          });
          dispatch({ type: "chat", msg: { id: uid(), from: "system", text: `Quick task ${id} for ${seatMeta[seat].name}, no planning. It starts when the seat is free.`, at: clockNow().slice(0, 5) } });
          return;
        }
        const planId = uid();
        const planning: Plan = { id: planId, goal: text, summary: "", tasks: [], status: "planning" };
        dispatch({ type: "plan", plan: planning });
        dispatch({ type: "view", view: { kind: "plan", id: planId } });
        later(1800, () => {
          const p = ref.current.plans.find((x) => x.id === planId);
          if (!p || p.status !== "planning") return;
          const plan = fx.fakePlanFor(text, planId);
          dispatch({ type: "plan", plan });
          dispatch({ type: "chat", msg: { id: uid(), from: "chair", text: plan.summary, at: clockNow().slice(0, 5), planId } });
        });
      },
      cancelPlan(id: number) {
        const p = ref.current.plans.find((x) => x.id === id);
        if (!p) return;
        dispatch({ type: "plan", plan: { ...p, status: "cancelled" } });
        dispatch({ type: "chat", msg: { id: uid(), from: "system", text: p.status === "planning" ? "Planning cancelled." : "Plan cancelled. Nothing was started.", at: clockNow().slice(0, 5) } });
        const first = ref.current.tasks.find((t) => t.state === "needs_you") ?? ref.current.tasks[0];
        dispatch({ type: "view", view: { kind: "task", id: first.id } });
      },
      editPlanTask(planId: number, key: string, patch: { title?: string; seat?: SeatId }) {
        const p = ref.current.plans.find((x) => x.id === planId);
        if (!p) return;
        dispatch({ type: "plan", plan: { ...p, tasks: p.tasks.map((t) => (t.key === key ? { ...t, ...patch } : t)) } });
      },
      approvePlan(id: number) {
        const p = ref.current.plans.find((x) => x.id === id);
        if (!p || p.status !== "ready") return;
        dispatch({ type: "plan", plan: { ...p, status: "approved" } });
        let next = Math.max(...ref.current.tasks.map((t) => t.id)) + 1;
        const ids: Record<string, number> = {};
        p.tasks.forEach((pt) => (ids[pt.key] = next++));
        p.tasks.forEach((pt) => {
          dispatch({
            type: "addTask",
            task: {
              id: ids[pt.key],
              title: pt.title,
              details: pt.details,
              seat: pt.seat,
              state: "todo",
              queued: true,
              acceptance: pt.acceptance,
              round: 0,
              maxRounds: ref.current.settings.maxRounds,
              dependsOn: pt.depends_on.map((k) => ids[k]),
              checker: ref.current.settings.checker,
              checks: [],
              whyThisSeat: pt.why_this_seat,
              updated: "now",
              log: [],
            },
          });
        });
        dispatch({ type: "chat", msg: { id: uid(), from: "system", text: `Approved. Tasks ${Object.values(ids).join(" and ")} are queued.`, at: clockNow().slice(0, 5) } });
        dispatch({ type: "view", view: { kind: "task", id: ids[p.tasks[0].key] } });
        toast("Plan approved. Tasks are queued", "good");
      },
    };
  }, [later]);

  // The fake runner: every few seconds, working Claude Code runs write a log line,
  // finish, and go through the check loop. The dispatcher starts queued tasks
  // whose seat is free and whose dependencies are Done (PLAN.md A7).
  useEffect(() => {
    const iv = window.setInterval(() => {
      const s = ref.current;
      for (const t of s.tasks) {
        if (t.state !== "working" || t.seat !== "claude") continue;
        const pos = s.scriptPos[t.id] ?? 0;
        if (pos < fx.liveLogScript.length) {
          const line = fx.liveLogScript[pos];
          dispatch({ type: "scriptStep", id: t.id });
          dispatch({ type: "patchTask", id: t.id, patch: {}, log: { kind: line.kind, text: line.text } });
        } else if (pos === fx.liveLogScript.length) {
          dispatch({ type: "scriptStep", id: t.id });
          dispatch({ type: "patchTask", id: t.id, patch: {}, log: { kind: "info", text: `Run ${t.round} finished. Checking.` } });
          window.setTimeout(() => actRef.current.runCheck(t.id, true), 900);
        }
      }
      // dispatcher
      const busy = new Set(s.tasks.filter((t) => ["working", "checking"].includes(t.state)).map((t) => t.seat));
      for (const t of [...s.tasks].reverse()) {
        if (t.state !== "todo" || !t.queued || !t.seat || busy.has(t.seat)) continue;
        const seat = s.seats.find((x) => x.id === t.seat);
        if (!seat?.enabled || seat.outUntil) continue;
        const depsDone = t.dependsOn.every((d) => s.tasks.find((x) => x.id === d)?.state === "done");
        if (!depsDone) continue;
        busy.add(t.seat);
        dispatch({ type: "patchTask", id: t.id, patch: { state: "working", round: 1, queued: false, branch: t.branch ?? branchFor(t), handoffPrompt: seat.mode === "handoff" ? defaultHandoff(t) : undefined }, log: { kind: "info", text: seat.mode === "handoff" ? `Handoff ready. Copy the prompt into the ${seat.name}.` : `Run 1 started in worktree task-${t.id}` } });
      }
    }, 3500);
    return () => clearInterval(iv);
  }, []);

  const actRef = useRef(actions);
  actRef.current = actions;

  return { state, actions };
}

function branchFor(t: Task) {
  const slug = t.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").split("-").slice(0, 5).join("-");
  return `rt/${t.id}-${slug}`;
}

function defaultHandoff(t: Task) {
  return `You're on the AI-News-Website team (Roundtable).\n\nTask: ${t.title}\n${t.details}\n\nDone when:\n${(t.acceptance.length ? t.acceptance : ["You've answered the task"]).map((a) => `- ${a}`).join("\n")}\n\nEnd with a short block titled "## For the team".`;
}

type Store = ReturnType<typeof useStoreValue>;
const Ctx = createContext<Store | null>(null);

export function StoreProvider({ children }: { children: ReactNode }) {
  const value = useStoreValue();
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useStore() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useStore outside StoreProvider");
  return v;
}

/** Derived helpers used across components. */
export function useDerived() {
  const { state } = useStore();
  const selectedTask = state.view.kind === "task" ? state.tasks.find((t) => t.id === (state.view as { id: number }).id) : undefined;
  const plan = state.view.kind === "plan" ? state.plans.find((p) => p.id === (state.view as { id: number }).id) : undefined;
  const openPrs = state.tasks.filter((t) => t.state === "review" && t.pr).length;
  return { selectedTask, plan, openPrs };
}
