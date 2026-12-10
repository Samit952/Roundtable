// Right column (A6): one card per seat with a usage meter, then alerts and notes.
// Meters are placeholders until usage is read (A10); they never show a made-up number.
import { useQuery } from "@tanstack/react-query";
import { SEAT_INFO, type SeatConfig, type SeatId, type TableInfo } from "../../../shared/types.ts";
import { api } from "../api.ts";
import { keys } from "../useTableEvents.ts";
import { SeatBadge, formatTime, seatStyle } from "./bits.tsx";

/** How many notes the panel shows (A6: "last 5 entries"). */
const NOTES_SHOWN = 5;

/** The shared notes feed (A9): what each seat told the team, newest first. */
function NotesFeed({ tableId }: { tableId: number }) {
  const notes = useQuery({ queryKey: keys.notes(tableId), queryFn: () => api.notes(tableId) });
  if (notes.error) return <p className="side-block__empty">Couldn’t load the notes.</p>;
  if (!notes.data) return <p className="side-block__empty">Loading the notes.</p>;
  if (notes.data.length === 0) return <p className="side-block__empty">No notes yet. Seats leave a short note here after each task.</p>;
  return (
    <ol className="notes-feed">
      {notes.data.slice(0, NOTES_SHOWN).map((n) => (
        <li key={n.id} className="notes-feed__item">
          <span className="notes-feed__who">
            {n.seat ? <SeatBadge seat={n.seat} /> : <span>You</span>}
            {n.taskId !== null && <span>task #{n.taskId}</span>}
            <span>{formatTime(n.createdAt)}</span>
          </span>
          <p className="notes-feed__text">{n.text}</p>
        </li>
      ))}
    </ol>
  );
}

const MODE_LABEL = { automatic: "Automatic", "hands-on": "Hands-on", handoff: "Handoff" } as const;

/** A meter with no reading yet draws an empty track and says so. */
export function UsageMeter({ label, percent }: { label: string; percent: number | null }) {
  const known = percent !== null;
  return (
    <div className="meter">
      <span className="meter__label">{label}</span>
      <span
        className="meter__track"
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        {...(known ? { "aria-valuenow": percent } : { "aria-valuetext": "No reading yet" })}
      >
        {known && <span className="meter__fill" style={{ transform: `scaleX(${Math.min(100, Math.max(0, percent)) / 100})` }} />}
      </span>
      <span className="meter__value">{known ? `${Math.round(percent)}%` : "No reading yet"}</span>
    </div>
  );
}

/** A10: the Antigravity CLI shares no percentage, so Roundtable counts its own runs. */
function RunsToday() {
  const usage = useQuery({ queryKey: keys.usage, queryFn: api.usage });
  const count = usage.data?.runsToday.agy;
  return (
    <div className="readout">
      <span className="meter__label">Runs today</span>
      <span className="readout__value">{count === undefined ? (usage.error ? "Couldn’t count" : "Counting") : count}</span>
    </div>
  );
}

function Usage({ seat }: { seat: SeatId }) {
  if (seat === "agy") return <RunsToday />;
  if (SEAT_INFO[seat].mode === "automatic") {
    return (
      <div className="meters">
        <UsageMeter label="5-hour" percent={null} />
        <UsageMeter label="Weekly" percent={null} />
      </div>
    );
  }
  return <p className="seat-card__status">OK. This app doesn’t share its usage, so you tell Roundtable when you hit its limit.</p>;
}

function SeatCard({ config, isChair }: { config: SeatConfig; isChair: boolean }) {
  const info = SEAT_INFO[config.seat];
  return (
    <li className="seat-card" data-enabled={config.enabled ? "true" : "false"}>
      <div className="seat-card__head">
        <span className="seat-badge seat-badge--name" style={seatStyle(config.seat)}>
          <span className="swatch" aria-hidden="true" />
          {info.name}
        </span>
        {isChair && <span className="chip chip--accent">Chair</span>}
        <span className="seat-card__mode">{config.enabled ? MODE_LABEL[info.mode] : "Off"}</span>
      </div>
      {config.role && <p className="seat-card__role">{config.role}</p>}
      {config.enabled && <Usage seat={config.seat} />}
    </li>
  );
}

export function SeatPanel({ table }: { table: TableInfo }) {
  // Seats that are on first, each group in A5 order.
  const seats = [...table.seats.filter((s) => s.enabled), ...table.seats.filter((s) => !s.enabled)];
  return (
    <section className="col col--seats" aria-labelledby="seats-head">
      <div className="col__head">
        <h2 id="seats-head">Seats and usage</h2>
      </div>
      <div className="col__body">
        <ul className="seat-cards panels">
          {seats.map((s) => (
            <SeatCard key={s.seat} config={s} isChair={s.seat === table.chairSeat} />
          ))}
        </ul>
        <section className="side-block" aria-labelledby="alerts-head">
          <h3 id="alerts-head">Alerts</h3>
          <p className="side-block__empty">No alerts. Usage warnings show here.</p>
        </section>
        <section className="side-block" aria-labelledby="notes-head">
          <h3 id="notes-head">Shared notes</h3>
          <NotesFeed tableId={table.id} />
        </section>
      </div>
    </section>
  );
}
