// Small fetch wrapper for the Roundtable API. The session token rides in the cookie.
import type {
  AgentsResponse,
  AlertsResponse,
  SeatId,
  SeatOut,
  UpdateUsageSettingsRequest,
  UsageAlert,
  UsageBridgeInfo,
  NotifySettings,
  PowerSettings,
  HealthResponse,
  RoutingStatsResponse,
  UpdatePowerRequest,
  UpdateNotifySettingsRequest,
  UsageSettings,
  ApprovePlanResponse,
  ChatReply,
  ChatResponse,
  CheckId,
  CheckInfo,
  CheckItem,
  ChecksResponse,
  CloneRequest,
  ConnectResponse,
  CreateNoteRequest,
  CreateTaskRequest,
  CreateTaskResponse,
  NoteInfo,
  NotesResponse,
  RunInfo,
  TaskRunsResponse,
  FillPlan,
  PickFolderResponse,
  Plan,
  PlanInfo,
  RunEvent,
  RunEventsResponse,
  StartTaskRequest,
  StartTaskResponse,
  SuggestedCheckResponse,
  TableInfo,
  TablesResponse,
  TaskChanges,
  TaskChecksResponse,
  TaskInfo,
  TasksResponse,
  UpdateTableRequest,
  UpdateTaskRequest,
  UsageResponse,
} from "../../shared/types.ts";
import { atMost } from "./lib/atMost.ts";

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** Roundtable was restarted, or this page was opened without its link. */
export const NO_SESSION = "No session. Open Roundtable with the link printed in the terminal.";

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${url}`, {
      method,
      headers: body === undefined ? {} : { "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  } catch {
    throw new ApiError("Can't reach the Roundtable server. Is it still running?", 0);
  }
  const json = (await res.json().catch(() => null)) as { error?: string } | null;
  if (res.status === 401) throw new ApiError(NO_SESSION, 401);
  if (!res.ok) throw new ApiError(json?.error ?? `Request failed (${res.status})`, res.status);
  return json as T;
}

/** Calls that wait for GitHub or a git hook. */
const slow = atMost(2);

export const api = {
  tables: () => request<TablesResponse>("GET", "/tables").then((r) => r.tables),
  table: (id: number) => request<TableInfo>("GET", `/tables/${id}`),
  connect: (path: string) => request<ConnectResponse>("POST", "/tables", { path }),
  init: (path: string) => request<ConnectResponse>("POST", "/tables/init", { path }),
  clone: (body: CloneRequest) => request<ConnectResponse>("POST", "/tables/clone", body),
  updateTable: (id: number, body: UpdateTableRequest) => request<TableInfo>("PATCH", `/tables/${id}`, body),
  suggestedCheck: (id: number) => request<SuggestedCheckResponse>("GET", `/tables/${id}/suggested-check`).then((r) => r.command),
  moveFolder: (id: number, path: string) => request<TableInfo>("POST", `/tables/${id}/folder`, { path }),
  checks: () => request<ChecksResponse>("GET", "/checks").then((r) => r.checks),
  check: (id: CheckId) => request<CheckItem>("GET", `/checks/${id}`),
  tasks: (tableId: number) => request<TasksResponse>("GET", `/tasks?tableId=${tableId}`).then((r) => r.tasks),
  createTask: (body: CreateTaskRequest) => request<CreateTaskResponse>("POST", "/tasks", body),
  updateTask: (id: number, body: UpdateTaskRequest) => request<TaskInfo>("PATCH", `/tasks/${id}`, body),
  deleteTask: (id: number) => request<{ ok: true }>("DELETE", `/tasks/${id}`),
  startTask: (id: number, body: StartTaskRequest = {}) => request<StartTaskResponse>("POST", `/tasks/${id}/start`, body),
  stopTask: (id: number) => request<{ ok: true }>("POST", `/tasks/${id}/stop`),
  taskChecks: (taskId: number) => request<TaskChecksResponse>("GET", `/tasks/${taskId}/checks`).then((r): CheckInfo[] => r.checks),
  commitTask: (id: number) => slow(() => request<TaskInfo>("POST", `/tasks/${id}/commit`)),
  approveTask: (id: number, pushAnyway?: string) => slow(() => request<TaskInfo>("POST", `/tasks/${id}/approve`, pushAnyway ? { pushAnyway } : {})),
  sendFeedback: (id: number, text: string) => slow(() => request<TaskInfo>("POST", `/tasks/${id}/feedback`, { text })),
  taskRuns: (taskId: number) => request<TaskRunsResponse>("GET", `/tasks/${taskId}/runs`).then((r): RunInfo[] => r.runs),
  taskChanges: (taskId: number) => request<TaskChanges>("GET", `/tasks/${taskId}/changes`),
  notes: (tableId: number, all: boolean) => request<NotesResponse>("GET", `/notes?tableId=${tableId}${all ? "&all=1" : ""}`),
  addNote: (tableId: number, text: string) => request<NoteInfo>("POST", "/notes", { tableId, text } satisfies CreateNoteRequest),
  deleteNote: (id: number) => request<{ ok: true }>("DELETE", `/notes/${id}`),
  writeAgents: (tableId: number) => request<AgentsResponse>("POST", `/tables/${tableId}/agents-md`),
  runEvents: (runId: number, after: number) =>
    request<RunEventsResponse>("GET", `/runs/${runId}/events?after=${after}`).then((r): RunEvent[] => r.events),
  usage: () => request<UsageResponse>("GET", "/usage"),
  usageSettings: () => request<UsageSettings>("GET", "/usage/settings"),
  saveUsageSettings: (body: UpdateUsageSettingsRequest) => request<UsageSettings>("PUT", "/usage/settings", body),
  alerts: () => request<AlertsResponse>("GET", "/alerts").then((r): UsageAlert[] => r.alerts),
  dismissAlert: (id: number) => request<{ ok: true }>("POST", `/alerts/${id}/dismiss`),
  /** "I hit the limit" with when it comes back, or null for "It's back". */
  seatLimit: (seat: SeatId, until: string | null) => request<{ out: SeatOut | null }>("POST", `/seats/${seat}/limit`, { until }),
  moveSeat: (taskId: number, seat: SeatId) => request<TaskInfo>("POST", `/tasks/${taskId}/move-seat`, { seat }),
  waitForLimit: (taskId: number) => request<TaskInfo>("POST", `/tasks/${taskId}/wait`),
  usageBridge: () => request<UsageBridgeInfo>("GET", "/usage/bridge"),
  setUsageBridge: (on: boolean) => request<UsageBridgeInfo>(on ? "POST" : "DELETE", "/usage/bridge"),
  syncIssues: (tableId: number) => slow(() => request<TableInfo>("POST", `/tables/${tableId}/issues/sync`)),
  notify: () => request<NotifySettings>("GET", "/notify"),
  saveNotify: (body: UpdateNotifySettingsRequest) => request<NotifySettings>("PUT", "/notify", body),
  testNotify: () => request<NotifySettings>("POST", "/notify/test"),
  health: () => request<HealthResponse>("GET", "/health"),
  routingStats: () => request<RoutingStatsResponse>("GET", "/routing/stats"),
  power: () => request<PowerSettings>("GET", "/power"),
  savePower: (body: UpdatePowerRequest) => request<PowerSettings>("PUT", "/power", body),
  /** Ask GitHub about the PRs in Review now (merged ones move to Done). */
  refreshPrs: () => request<{ ok: true }>("POST", "/prs/refresh"),
  chat: (tableId: number) => request<ChatResponse>("GET", `/chat?tableId=${tableId}`),
  sendChat: (tableId: number, text: string) => request<ChatReply>("POST", "/chat", { tableId, text }),
  fill: (tableId: number, taskIds?: number[]) => request<{ plan: PlanInfo }>("POST", "/plans/fill", taskIds ? { tableId, taskIds } : { tableId }),
  approvePlan: (id: number, draft?: Plan | FillPlan) => request<ApprovePlanResponse>("POST", `/plans/${id}/approve`, draft ? { draft } : {}),
  cancelPlan: (id: number) => request<PlanInfo>("POST", `/plans/${id}/cancel`),
  pickFolder: () => request<PickFolderResponse>("POST", "/system/pick-folder").then((r) => r.path),
};
