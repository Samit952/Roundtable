// The Chair on the page (Step 5): the chat thread, plans, approving and cancelling.
// The server tells every tab when the thread or a plan changes ("chat" events).
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { parseChat } from "../../shared/chat.ts";
import type { ChatReply, FillPlan, Plan, PlanInfo, TableInfo } from "../../shared/types.ts";
import { api } from "./api.ts";
import { planKey, setDraft } from "./lib/drafts.ts";
import { ensureSeatOn } from "./taskMutations.ts";
import { keys } from "./useTableEvents.ts";

export function useChat(tableId: number) {
  return useQuery({ queryKey: keys.chat(tableId), queryFn: () => api.chat(tableId) });
}

/** The newest plan waiting for approval, if any: the one the graph previews. */
export function readyPlan(plans: PlanInfo[] | undefined): PlanInfo | null {
  return [...(plans ?? [])].reverse().find((p) => p.status === "ready" && p.draft !== null) ?? null;
}

function refresh(qc: ReturnType<typeof useQueryClient>, tableId: number) {
  void qc.invalidateQueries({ queryKey: keys.chat(tableId) });
  void qc.invalidateQueries({ queryKey: keys.tasks(tableId) });
}

/** A chat bar message: a goal for the Chair, or "@seat ..." (a seat that is off is turned on first). */
export function useSendChat(table: TableInfo) {
  const qc = useQueryClient();
  return useMutation<ChatReply, Error, string>({
    mutationFn: async (text) => {
      const parsed = parseChat(text);
      if (parsed.ok && parsed.seat) await ensureSeatOn(qc, table, parsed.seat);
      return api.sendChat(table.id, text);
    },
    onSettled: () => refresh(qc, table.id),
  });
}

export function useFill(tableId: number) {
  const qc = useQueryClient();
  return useMutation<{ plan: PlanInfo }, Error, number[] | undefined>({
    mutationFn: (ids) => api.fill(tableId, ids),
    onSettled: () => refresh(qc, tableId),
  });
}

export function useApprovePlan(tableId: number) {
  const qc = useQueryClient();
  return useMutation<unknown, Error, { id: number; draft?: Plan | FillPlan }>({
    mutationFn: ({ id, draft }) => api.approvePlan(id, draft),
    onSuccess: (_answer, { id }) => setDraft(planKey(id), undefined),
    onSettled: () => refresh(qc, tableId),
  });
}

export function useCancelPlan(tableId: number) {
  const qc = useQueryClient();
  return useMutation<PlanInfo, Error, number>({
    mutationFn: (id) => api.cancelPlan(id),
    onSuccess: (_answer, id) => setDraft(planKey(id), undefined),
    onSettled: () => refresh(qc, tableId),
  });
}
