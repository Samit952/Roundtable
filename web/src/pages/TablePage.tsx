import { useEffect, useState, type CSSProperties } from "react";
import { SEAT_INFO, type TableInfo } from "../../../shared/types.ts";
import { api } from "../api.ts";
import { navigate } from "../router.ts";

// Placeholder until Step 3 builds the three-column main screen.
export function TablePage({ id }: { id: number }) {
  const [state, setState] = useState<{ kind: "loading" } | { kind: "error"; message: string } | { kind: "ready"; table: TableInfo }>({
    kind: "loading",
  });

  useEffect(() => {
    api
      .table(id)
      .then((table) => setState({ kind: "ready", table }))
      .catch((err: unknown) => setState({ kind: "error", message: err instanceof Error ? err.message : "Couldn't load the table" }));
  }, [id]);

  if (state.kind === "loading") {
    return (
      <div className="page" aria-busy="true">
        <span className="skeleton skeleton--title" />
      </div>
    );
  }
  if (state.kind === "error") {
    return (
      <div className="page">
        <div className="notice notice--error" role="alert">
          <p>{state.message}</p>
          <div className="actions">
            <button type="button" className="btn" onClick={() => navigate("/")}>
              Back to the welcome page
            </button>
          </div>
        </div>
      </div>
    );
  }

  const { table } = state;
  return (
    <div className="page">
      <section className="intro">
        <h1>{table.name}</h1>
        <p className="path">{table.path}</p>
        <div className="chips">
          <span className="chip chip--cool">{table.baseBranch}</span>
          <span className="chip">{table.githubRepo ? `GitHub ${table.githubRepo}` : "Local only"}</span>
          <span className="chip">Chair: {SEAT_INFO[table.chairSeat].name}</span>
        </div>
      </section>
      <section className="step" aria-labelledby="seats">
        <div className="step__head">
          <h2 id="seats">Seats</h2>
        </div>
        <ul className="seat-list panels">
          {table.seats.map((s) => (
            <li key={s.seat}>
              <span className="seat-name">
                <span className="swatch" style={{ "--seat-color": `var(--seat-${s.seat})` } as CSSProperties} aria-hidden="true" />
                {SEAT_INFO[s.seat].name}
              </span>
              <span className="check__detail">{s.enabled ? s.role : "Off"}</span>
              <span className="mode">{SEAT_INFO[s.seat].mode}</span>
            </li>
          ))}
        </ul>
        <p className="step__note">Tasks, the workflow and the chat bar arrive in the next build step.</p>
      </section>
      <div className="actions">
        <button type="button" className="btn" onClick={() => navigate("/")}>
          Connect another table
        </button>
      </div>
    </div>
  );
}
