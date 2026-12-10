// A tiny history-API router: "/" is the welcome page, "/table/:id" a table.
// On a table, ?task=<id> opens that task's drawer and ?task=new the new-task form.
import { useEffect, useState } from "react";

export type DrawerRoute = number | "new" | null;
export type Route = { page: "welcome" } | { page: "table"; id: number; task: DrawerRoute };

export function parseRoute(pathname: string, search = ""): Route {
  const m = /^\/table\/(\d+)\/?$/.exec(pathname);
  if (!m?.[1]) return { page: "welcome" };
  const task = new URLSearchParams(search).get("task");
  const drawer: DrawerRoute = task === "new" ? "new" : task && /^\d+$/.test(task) ? Number(task) : null;
  return { page: "table", id: Number(m[1]), task: drawer };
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
