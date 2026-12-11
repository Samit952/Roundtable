// A tiny history-API router: "/" is the welcome page, "/table/:id" a table.
// On a table, ?task=<id> opens that task's drawer, ?task=new the new-task form,
// and ?plan=<id> the Chair's plan for review and editing.
import { useEffect, useState } from "react";

export type DrawerRoute = number | "new" | null;
export type Route = { page: "welcome" } | { page: "table"; id: number; task: DrawerRoute; plan: number | null };

export function parseRoute(pathname: string, search = ""): Route {
  const m = /^\/table\/(\d+)\/?$/.exec(pathname);
  if (!m?.[1]) return { page: "welcome" };
  const query = new URLSearchParams(search);
  const task = query.get("task");
  const plan = query.get("plan");
  const drawer: DrawerRoute = task === "new" ? "new" : task && /^\d+$/.test(task) ? Number(task) : null;
  return { page: "table", id: Number(m[1]), task: drawer, plan: drawer === null && plan && /^\d+$/.test(plan) ? Number(plan) : null };
}

export function planUrl(tableId: number, planId: number): string {
  return `/table/${tableId}?plan=${planId}`;
}

export function tableUrl(id: number, task: DrawerRoute = null): string {
  return task === null ? `/table/${id}` : `/table/${id}?task=${task}`;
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
