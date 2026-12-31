import { useEffect, useState } from "react";
import { NO_SESSION, api, ApiError } from "./api.ts";
import { Shell } from "./components/Shell.tsx";
import { ErrorScreen } from "./components/ErrorScreen.tsx";
import { TablePage } from "./pages/TablePage.tsx";
import { Welcome } from "./pages/Welcome.tsx";
import { useRoute } from "./router.ts";

type Session = "checking" | "ok" | "no-token" | "offline";

export function App() {
  return (
    <ErrorScreen>
      <Pages />
    </ErrorScreen>
  );
}

function Pages() {
  const route = useRoute();
  const [session, setSession] = useState<Session>("checking");

  // Asked again every few seconds until it works, so the page opens by itself once Roundtable is back.
  useEffect(() => {
    if (session === "ok") return;
    const ask = () =>
      api
        .tables()
        .then(() => setSession("ok"))
        .catch((err: unknown) => setSession(err instanceof ApiError && err.status === 401 ? "no-token" : "offline"));
    if (session === "checking") void ask();
    const again = setInterval(() => void ask(), 5000);
    return () => clearInterval(again);
  }, [session]);

  // The table screen brings its own shell, with the table's controls in the top bar.
  if (session === "ok" && route.page === "table") return <TablePage key={route.id} id={route.id} task={route.task} tab={route.tab} plan={route.plan} />;

  return (
    <Shell>
      {session === "checking" && (
        <div className="page loading" aria-busy="true">
          <p role="status">Opening Roundtable</p>
        </div>
      )}
      {(session === "no-token" || session === "offline") && (
        <div className="page">
          <div className="notice notice--error" role="alert">
            <p>
              {session === "no-token"
                ? NO_SESSION
                : "Can't reach the Roundtable server. Start it with npm.cmd start."}
            </p>
          </div>
        </div>
      )}
      {session === "ok" && <Welcome />}
    </Shell>
  );
}
