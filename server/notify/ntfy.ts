// Sends one push through ntfy (A11): a JSON POST to the server's root URL,
// which takes any text in the title (headers would mangle non-ASCII).
import { cutTo } from "../../shared/text.js";

export type Push = {
  title: string;
  message: string;
  /** Opened when the push is tapped: the PR on GitHub when there is one. */
  click?: string | undefined;
  /** ntfy tags, shown as emoji on the phone. */
  tags?: string[];
  /** 1 (min) to 5 (max); ntfy's default is 3. */
  priority?: number;
};

export type FetchFn = (url: string, init: RequestInit) => Promise<Response>;

/** Throws with a short reason when the server doesn't take the push. */
export async function sendNtfy(fetchFn: FetchFn, server: string, topic: string, push: Push): Promise<void> {
  const body: Record<string, unknown> = { topic, title: cutTo(push.title, 200), message: cutTo(push.message, 3000) };
  if (push.click && /^https:\/\//.test(push.click)) body.click = push.click;
  if (push.tags?.length) body.tags = push.tags;
  if (push.priority) body.priority = push.priority;
  let res: Response;
  try {
    res = await fetchFn(server, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
  } catch (err) {
    const why = err instanceof Error ? (err.name === "TimeoutError" ? "no answer in 10 seconds" : err.message) : String(err);
    throw new Error(`Couldn't reach ${server}: ${why}`, { cause: err });
  }
  if (!res.ok) {
    const text = (await res.text().catch(() => "")).slice(0, 200).trim();
    throw new Error(`${server} answered ${res.status}${text ? `: ${text}` : ""}`);
  }
}
