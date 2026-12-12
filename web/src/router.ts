// A tiny history-API router: "/" is the welcome page, "/table/:id" a table.
// On a table, ?task=<id> picks a task (the middle shows it), &tab=<tab> opens its
// details drawer on that tab, ?task=new opens the new-task dialog, and ?plan=<id>
// opens the Chair's plan for review and editing.
import { useEffect, useState } from "react";

export const DRAWER_TABS = ["overview", "log", "changes", "checks"] as const;
export type DrawerTab = (typeof DRAWER_TABS)[number];

export type TaskRoute = number | "new" | null;
export type Route =
  | { page: "welcome" }
  | { page: "table"; id: number; task: TaskRoute; tab: DrawerTab | null; plan: number | null };

export function parseRoute(pathname: string, search = ""): Route {
  const m = /^\/table\/(\d+)\/?$/.exec(pathname);
  if (!m?.[1]) return { page: "welcome" };
  const query = new URLSearchParams(search);
  const task = query.get("task");
  const plan = query.get("plan");
  const tabText = query.get("tab");
  const picked: TaskRoute = task === "new" ? "new" : task && /^\d+$/.test(task) ? Number(task) : null;
  const tab = typeof picked === "number" && (DRAWER_TABS as readonly string[]).includes(tabText ?? "") ? (tabText as DrawerTab) : null;
  return { page: "table", id: Number(m[1]), task: picked, tab, plan: picked === null && plan && /^\d+$/.test(plan) ? Number(plan) : null };
}

export function planUrl(tableId: number, planId: number): string {
  return `/table/${tableId}?plan=${planId}`;
}

export function tableUrl(id: number, task: TaskRoute = null, tab: DrawerTab | null = null): string {
  if (task === null) return `/table/${id}`;
  return tab && task !== "new" ? `/table/${id}?task=${task}&tab=${tab}` : `/table/${id}?task=${task}`;
}

/** `replace` swaps the history entry instead of adding one, and keeps the scroll position. */
export function navigate(to: string, opts: { replace?: boolean } = {}): void {
  if (opts.replace) window.history.replaceState(null, "", to);
  else window.history.pushState(null, "", to);
  window.dispatchEvent(new PopStateEvent("popstate"));
  if (!opts.replace && !to.includes("?")) window.scrollTo({ top: 0 });
}

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parseRoute(window.location.pathname, window.location.search));
  useEffect(() => {
    const onPop = () => setRoute(parseRoute(window.location.pathname, window.location.search));
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  return route;
}
