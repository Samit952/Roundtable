import { useEffect, useState } from "react";
import type { HealthResponse } from "../../shared/types.ts";

type Status = { kind: "loading" } | { kind: "ok"; version: string } | { kind: "no-token" } | { kind: "error" };

// Placeholder page for Step 1. The real screens come in Step 2 onward.
export function App() {
  const [status, setStatus] = useState<Status>({ kind: "loading" });

  useEffect(() => {
    fetch("/api/health")
      .then(async (res) => {
        if (res.status === 401) return setStatus({ kind: "no-token" });
        if (!res.ok) return setStatus({ kind: "error" });
        const body = (await res.json()) as HealthResponse;
        setStatus({ kind: "ok", version: body.version });
      })
      .catch(() => setStatus({ kind: "error" }));
  }, []);

  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-3 bg-neutral-950 text-neutral-100">
      <h1 className="text-4xl font-semibold tracking-tight">Roundtable</h1>
      <p className="text-sm text-neutral-400">
        {status.kind === "loading" && "Connecting…"}
        {status.kind === "ok" && `Server ok · v${status.version}`}
        {status.kind === "no-token" && "No session. Open Roundtable with the link printed in the terminal."}
        {status.kind === "error" && "Can't reach the Roundtable server."}
      </p>
    </main>
  );
}
