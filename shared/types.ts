// Types shared by the server and the web app.

export const SEAT_IDS = ["claude", "agy", "agy-app", "gemini-app", "chatgpt"] as const;
export type SeatId = (typeof SEAT_IDS)[number];

export const TASK_STATES = [
  "todo",
  "working",
  "checking",
  "needs_you",
  "review",
  "waiting_for_limit",
  "done",
  "failed",
] as const;
export type TaskState = (typeof TASK_STATES)[number];

export type HealthResponse = {
  ok: true;
  name: "roundtable";
  version: string;
};

export type ApiError = {
  error: string;
};
