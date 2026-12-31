import { MutationCache, QueryClient } from "@tanstack/react-query";

/**
 * Live updates (SSE) normally refresh the data; refetching after our own changes
 * too keeps this tab right even while the stream reconnects. The server runs on this
 * same computer, so nothing waits for the internet: Stop works without it.
 */
export function makeQueryClient(): QueryClient {
  const client: QueryClient = new QueryClient({
    defaultOptions: {
      queries: { staleTime: 30_000, refetchOnWindowFocus: false, retry: 1, networkMode: "always" },
      mutations: { networkMode: "always" },
    },
    mutationCache: new MutationCache({
      onSuccess: () => {
        void client.invalidateQueries({ queryKey: ["tasks"] });
      },
    }),
  });
  return client;
}
