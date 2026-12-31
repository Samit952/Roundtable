// Task changes show at once (optimistic) and roll back if the server says no.
// The server's answer, then a refetch, always has the last word.
import { useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { CreateTaskRequest, SeatId, TableInfo, TaskInfo, UpdateTaskRequest } from "../../shared/types.ts";
import { api } from "./api.ts";
import { keys } from "./useTableEvents.ts";

/** True for a task the server hasn't saved yet (it has a temporary negative id). */
export function isPending(task: Pick<TaskInfo, "id">): boolean {
  return task.id < 0;
}

let nextTempId = -1;

/**
 * A seat that is off can't take tasks, so picking one ("off, turn on") turns
 * it on at this table first, keeping its role.
 */
export async function ensureSeatOn(qc: QueryClient, table: TableInfo, seat: SeatId | null | undefined): Promise<void> {
  if (!seat) return;
  const config = table.seats.find((s) => s.seat === seat);
  if (!config || config.enabled) return;
  const saved = await api.updateTable(table.id, { seats: [{ ...config, enabled: true }] });
  qc.setQueryData(keys.table(table.id), saved);
  void qc.invalidateQueries({ queryKey: keys.tables });
}

type Snapshot = { before: TaskInfo[] | undefined };

export function useCreateTask(table: TableInfo) {
  const qc = useQueryClient();
  const key = keys.tasks(table.id);
  return useMutation<TaskInfo, Error, Omit<CreateTaskRequest, "tableId">, Snapshot & { tempId: number }>({
    mutationFn: async (draft) => {
      await ensureSeatOn(qc, table, draft.seat);
      return api.createTask({ tableId: table.id, ...draft });
    },
    onMutate: async (draft) => {
      await qc.cancelQueries({ queryKey: key });
      const before = qc.getQueryData<TaskInfo[]>(key);
      const tempId = nextTempId--;
      const now = new Date().toISOString();
      const temp: TaskInfo = {
        id: tempId,
        tableId: table.id,
        title: draft.title,
        details: draft.details ?? "",
        seat: draft.seat,
        whyThisSeat: null,
        state: "todo",
        acceptance: draft.acceptance ?? [],
        dependsOn: draft.dependsOn ?? [],
        round: 0,
        branch: null,
        prUrl: null,
        prState: null,
        result: null,
        pushHold: null,
        chairFills: draft.chairFills ?? false,
        queued: false,
        planId: null,
        checker: null,
        limitFallback: null,
        issueUrl: null,
        fromIssue: false,
        runId: null,
        running: false,
        kind: null,
        difficulty: null,
        model: null,
        effort: null,
        createdAt: now,
        updatedAt: now,
      };
      qc.setQueryData<TaskInfo[]>(key, (list) => [...(list ?? []), temp]);
      return { before, tempId };
    },
    onSuccess: (saved, _draft, ctx) => {
      qc.setQueryData<TaskInfo[]>(key, (list) => (list ?? []).map((t) => (t.id === ctx.tempId ? saved : t)));
    },
    onError: (_err, _draft, ctx) => {
      if (ctx) qc.setQueryData(key, ctx.before);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: key }),
  });
}

export function useUpdateTask(table: TableInfo, taskId: number) {
  const qc = useQueryClient();
  const key = keys.tasks(table.id);
  return useMutation<TaskInfo, Error, UpdateTaskRequest, Snapshot>({
    mutationFn: async (patch) => {
      await ensureSeatOn(qc, table, patch.seat);
      return api.updateTask(taskId, patch);
    },
    onMutate: async (patch) => {
      await qc.cancelQueries({ queryKey: key });
      const before = qc.getQueryData<TaskInfo[]>(key);
      const now = new Date().toISOString();
      qc.setQueryData<TaskInfo[]>(key, (list) =>
        (list ?? []).map((t) => {
          if (t.id !== taskId) return t;
          const next: TaskInfo = { ...t, updatedAt: now };
          if (patch.title !== undefined) next.title = patch.title;
          if (patch.details !== undefined) next.details = patch.details;
          if (patch.seat !== undefined) next.seat = patch.seat;
          if (patch.acceptance !== undefined) next.acceptance = patch.acceptance;
          if (patch.dependsOn !== undefined) next.dependsOn = patch.dependsOn;
          if (patch.state !== undefined) next.state = patch.state;
          if (patch.chairFills !== undefined) next.chairFills = patch.chairFills;
          if (patch.checker !== undefined) next.checker = patch.checker;
          if (patch.kind !== undefined) next.kind = patch.kind;
          if (patch.difficulty !== undefined) next.difficulty = patch.difficulty;
          if (patch.model !== undefined) next.model = patch.model;
          if (patch.effort !== undefined) next.effort = patch.effort;
          return next;
        }),
      );
      return { before };
    },
    onSuccess: (saved) => {
      qc.setQueryData<TaskInfo[]>(key, (list) => (list ?? []).map((t) => (t.id === saved.id ? saved : t)));
    },
    onError: (_err, _patch, ctx) => {
      if (ctx) qc.setQueryData(key, ctx.before);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: key }),
  });
}

/** Starts a run. `seat` picks one for a task that has none. */
export function useStartTask(table: TableInfo, taskId: number) {
  const qc = useQueryClient();
  const key = keys.tasks(table.id);
  return useMutation<TaskInfo, Error, { seat?: SeatId } | undefined>({
    mutationFn: async (body) => {
      await ensureSeatOn(qc, table, body?.seat);
      return (await api.startTask(taskId, body ?? {})).task;
    },
    onSuccess: (saved) => {
      qc.setQueryData<TaskInfo[]>(key, (list) => (list ?? []).map((t) => (t.id === saved.id ? saved : t)));
    },
    onSettled: () => qc.invalidateQueries({ queryKey: key }),
  });
}

/** Stops a running task; the server kills the seat's process tree. */
export function useStopTask(table: TableInfo, taskId: number) {
  const qc = useQueryClient();
  return useMutation<{ ok: true }, Error, void>({
    mutationFn: () => api.stopTask(taskId),
    onSettled: () => qc.invalidateQueries({ queryKey: keys.tasks(table.id) }),
  });
}
