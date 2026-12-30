import { createContext, memo, useContext } from "react";
import { Handle, type NodeProps } from "@xyflow/react";
import { Bot, Check, Crown, GitMerge, GitPullRequest, Hand, Hourglass, Link2, ScanSearch, Target, X } from "lucide-react";
import { cx } from "../../lib/meta.ts";
import { type StepData, type StepNode as StepNodeType } from "./buildFlow.ts";

/** Clicking a step opens the drawer (or the task it waits for); the graph provides the handler. */
export const StepOpenContext = createContext<(data: StepData) => void>(() => {});

const icons = { dep: Link2, chair: Crown, run: Bot, check: ScanSearch, you: Hand, pr: GitPullRequest, merge: GitMerge, goal: Target, "plan-task": Bot };

export const StepNode = memo(function StepNode({ data }: NodeProps<StepNodeType>) {
  const open = useContext(StepOpenContext);
  const pos = data.sides;
  const along = pos.loopAt === undefined ? undefined : { left: `${pos.loopAt}%` };
  const Icon = data.status === "blocked" && data.kind === "run" ? Hourglass : icons[data.kind];
  const color = data.color ?? "var(--ink-3)";
  const st = data.status;

  return (
    <div className="relative">
      <Handle type="target" position={pos.in} isConnectable={false} />
      <Handle type="source" position={pos.out} isConnectable={false} />
      {data.loop === "source" && <Handle id="loop-out" type="source" position={pos.loop} style={along} isConnectable={false} />}
      {data.loop === "target" && <Handle id="loop-in" type="target" position={pos.loop} style={along} isConnectable={false} />}

      <button
        type="button"
        onClick={() => open(data)}
        className={cx(
          // The map turns the pointer off for boxes that can't be dragged or selected.
          "nodrag nopan pointer-events-auto group w-[200px] cursor-pointer rounded-md border bg-raised px-3 py-2.5 text-left transition-[border-color,box-shadow,opacity,transform] duration-200 hover:-translate-y-px",
          (st === "upcoming" || st === "draft") && "border-dashed bg-surface",
          st === "upcoming" && "opacity-70",
          st === "done" && "border-line",
          st === "failed" && "border-[color-mix(in_oklab,var(--danger)_55%,transparent)]",
          st === "blocked" && "border-line-strong",
        )}
        style={
          st === "active"
            ? { borderColor: color, boxShadow: `0 0 0 3px color-mix(in oklab, ${color} 16%, transparent), var(--shadow)` }
            : st === "needs"
              ? { borderColor: "var(--attention)", boxShadow: "0 0 0 3px var(--attention-soft), var(--shadow)" }
              : st === "draft"
                ? { borderColor: `color-mix(in oklab, ${color} 60%, transparent)` }
                : st === "upcoming"
                  ? { borderColor: "var(--line-strong)" }
                  : undefined
        }
      >
        <div className="flex items-center gap-2">
          <span className="grid size-6 shrink-0 place-items-center rounded-full" style={{ background: `color-mix(in oklab, ${color} 16%, transparent)`, color }} aria-hidden="true">
            <Icon size={13} strokeWidth={2.2} className={st === "active" && data.kind === "check" ? "anim-pulse" : undefined} />
          </span>
          <span dir="auto" className="truncate text-sm font-semibold text-ink">{data.title}</span>
        </div>
        <p className="mt-1.5 line-clamp-2 text-xs text-ink-2">{data.subtitle}</p>
        {data.badge && (
          <div className="mt-2 flex items-center gap-1.5 text-xs font-medium">
            <StatusMark status={st} color={color} />
            <span className={cx(st === "needs" ? "text-attention" : st === "failed" ? "text-danger" : st === "active" ? "text-ink" : "text-ink-3")}>{data.badge}</span>
          </div>
        )}
      </button>
    </div>
  );
});

function StatusMark({ status, color }: { status: string; color: string }) {
  if (status === "done") return <Check size={12} className="text-ink-3" aria-hidden="true" />;
  if (status === "failed") return <X size={12} className="text-danger" aria-hidden="true" />;
  if (status === "active") return <span className="anim-pulse size-1.5 rounded-full" style={{ background: color }} aria-hidden="true" />;
  if (status === "needs") return <span className="size-1.5 rounded-full bg-attention" aria-hidden="true" />;
  return <span className="size-1.5 rounded-full border border-ink-3" aria-hidden="true" />;
}
