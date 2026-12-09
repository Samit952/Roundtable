// A tiny history-API router: "/" is the welcome page, "/table/:id" a table.
import { useEffect, useState } from "react";

export type Route = { page: "welcome" } | { page: "table"; id: number };

export function parseRoute(pathname: string): Route {
  const m = /^\/table\/(\d+)\/?$/.exec(pathname);
  return m?.[1] ? { page: "table", id: Number(m[1]) } : { page: "welcome" };
}

export function navigate(to: string): void {
  window.history.pushState(null, "", to);
  window.dispatchEvent(new PopStateEvent("popstate"));
  window.scrollTo({ top: 0 });
}

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parseRoute(window.location.pathname));
  useEffect(() => {
    const onPop = () => setRoute(parseRoute(window.location.pathname));
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  return route;
}
