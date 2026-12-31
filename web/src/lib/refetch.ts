// Refetching data that changes while it is being fetched.
import type { QueryClient, QueryKey } from "@tanstack/react-query";

/**
 * Fetches everything under a key again. An answer that is on its way is waited for, and
 * then asked for once more, however many changes came in meanwhile: starting over at
 * each one would never finish when they come faster than the answers.
 */
export function refetcher(qc: QueryClient): (key: QueryKey) => void {
  const cache = qc.getQueryCache();
  const waiting = new Set<string>();
  return (key) => {
    for (const query of cache.findAll({ queryKey: key })) {
      const again = () => void qc.invalidateQueries({ queryKey: query.queryKey, exact: true });
      if (query.state.fetchStatus !== "fetching") {
        again();
        continue;
      }
      if (waiting.has(query.queryHash)) continue;
      waiting.add(query.queryHash);
      const stop = cache.subscribe((e) => {
        if (e.query !== query || (e.type !== "removed" && query.state.fetchStatus === "fetching")) return;
        stop();
        waiting.delete(query.queryHash);
        again();
      });
    }
  };
}
