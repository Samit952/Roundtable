import { useCallback, useEffect, useId, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { CHAIR_DEFAULTS, modelLabel } from "../../../shared/models.ts";
import { CHAIR_SEATS, SEAT_INFO, type ChairSeat, type CheckId, type ConnectResponse, type SeatConfig, type TableInfo } from "../../../shared/types.ts";
import { api, ApiError } from "../api.ts";
import { Checklist, type ChecksState } from "../components/Checklist.tsx";
import { focusNext, moveIn } from "../lib/focus.ts";
import { startingChair } from "../lib/seats.ts";
import { navigate } from "../router.ts";

const MODES = ["folder", "github"] as const;
type Mode = (typeof MODES)[number];

function message(err: unknown): string {
  return err instanceof ApiError || err instanceof Error ? err.message : "Something went wrong";
}

/** Does the server's answer to a clone speak of "Clone into"? Else it is about the link. */
export function aboutFolder(problem: string): boolean {
  return /^(?:Enter a folder path|Use a full path|No folder at )| already exists and isn't empty/.test(problem);
}

const FIRST_BOX = "#repo-url, input[name=folder]";

/** A path field with a Browse button that opens the Windows folder dialog. */
function FolderField({
  label,
  value,
  onChange,
  help,
  disabled,
  name,
  invalid,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  help: string;
  disabled: boolean;
  name: string;
  invalid: boolean;
}) {
  const id = useId();
  const [picking, setPicking] = useState(false);
  const [pickError, setPickError] = useState<string | null>(null);
  return (
    <div className="field">
      <label className="field__label" htmlFor={id}>
        {label}
      </label>
      <div className="field__row">
        <input
          id={id}
          name={name}
          className="input input--mono"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="C:\Users\you\code\project"
          autoComplete="off"
          spellCheck={false}
          disabled={disabled}
          aria-invalid={invalid}
          aria-describedby={`${id}-help`}
        />
        <button
          type="button"
          className="btn"
          disabled={disabled || picking}
          aria-busy={picking}
          onClick={() => {
            setPicking(true);
            setPickError(null);
            api
              .pickFolder()
              .then((p) => p && onChange(p))
              .catch((err: unknown) => setPickError(message(err)))
              .finally(() => setPicking(false));
          }}
        >
          {picking ? "Waiting for you" : "Browse"}
        </button>
      </div>
      <p className="field__help" id={`${id}-help`}>
        {pickError ? <span className="error-text">{pickError}</span> : help}
      </p>
    </div>
  );
}

function ConnectStep({ onConnected }: { onConnected: (t: TableInfo, leftOut: string[]) => void }) {
  const [mode, setMode] = useState<Mode>("folder");
  const [folder, setFolder] = useState("");
  const [url, setUrl] = useState("");
  const [parent, setParent] = useState("");
  const [busy, setBusy] = useState<null | "connect" | "init" | "clone">(null);
  const [error, setError] = useState<string | null>(null);
  const [needsInit, setNeedsInit] = useState<{ path: string; isRepo?: boolean } | null>(null);
  const formRef = useRef<HTMLFormElement>(null);

  const handle = async (kind: "connect" | "init" | "clone", call: () => Promise<ConnectResponse>) => {
    setBusy(kind);
    setError(null);
    try {
      const res = await call();
      if ("needsInit" in res) {
        setNeedsInit(res);
        focusNext("#other-folder"); // the one that changes nothing, so a second Enter doesn't either
      } else onConnected(res.table, res.leftOut ?? []);
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(null);
    }
  };

  // A box that is switched off can't take the focus, so this waits for the answer to be in.
  useEffect(() => {
    if (error !== null && busy === null) formRef.current?.querySelector<HTMLElement>(mode === "github" && aboutFolder(error) ? "[name=parent]" : "input")?.focus();
  }, [error, busy, mode]);

  const pick = (m: Mode) => {
    setMode(m);
    setError(null);
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (mode === "folder") void handle("connect", () => api.connect(folder));
    else void handle("clone", () => api.clone({ url, parentDir: parent }));
  };

  if (needsInit) {
    return (
      <div className="notice notice--ask">
        <p>
          {needsInit.isRepo ? "This project has no commits yet. Tasks need a first one to start from." : "This folder isn’t a git repo yet. Roundtable needs one, so each AI can work on its own branch."}
        </p>
        <p className="path">{needsInit.path}</p>
        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}
        <div className="actions">
          <button
            type="button"
            className="btn btn--primary"
            disabled={busy !== null}
            aria-busy={busy === "init"}
            onClick={() => void handle("init", () => api.init(needsInit.path))}
          >
            {busy === "init" ? "Setting it up" : needsInit.isRepo ? "Make the first commit" : "Make this a git repo"}
          </button>
          <button
            type="button"
            id="other-folder"
            className="btn btn--text"
            onClick={() => {
              setNeedsInit(null);
              focusNext(FIRST_BOX);
            }}
            disabled={busy !== null}
          >
            Choose another folder
          </button>
        </div>
        <p className="step__note">This {needsInit.isRepo ? "saves" : "runs git init in that folder and saves"} your files as the first commit. Your files stay as they are, and secret ones like .env are left out of it.</p>
      </div>
    );
  }

  return (
    <form className="panel" onSubmit={submit} ref={formRef} noValidate>
      <div className="tabs" role="tablist" aria-label="How to connect">
        {(
          [
            ["folder", "Choose a folder"],
            ["github", "Paste a GitHub repo link"],
          ] as const
        ).map(([m, label]) => (
          <button
            key={m}
            type="button"
            role="tab"
            className="tab"
            id={`connect-${m}`}
            aria-selected={mode === m}
            tabIndex={mode === m ? 0 : -1}
            onClick={() => pick(m)}
            onKeyDown={(e) => {
              const to = moveIn(e.key, MODES.indexOf(m), MODES.length, true);
              if (to === null) return;
              e.preventDefault();
              pick(MODES[to]!);
              document.getElementById(`connect-${MODES[to]!}`)?.focus();
            }}
          >
            {label}
          </button>
        ))}
      </div>

      {mode === "folder" ? (
        <FolderField
          label="Project folder"
          name="folder"
          value={folder}
          onChange={setFolder}
          help="Paste a path, or browse to it. A folder inside a repo connects the whole repo."
          disabled={busy !== null}
          invalid={error !== null}
        />
      ) : (
        <>
          <div className="field">
            <label className="field__label" htmlFor="repo-url">
              Repo link
            </label>
            <input
              id="repo-url"
              name="repo-url"
              className="input input--mono"
              type="url"
              inputMode="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://github.com/owner/repo"
              autoComplete="off"
              spellCheck={false}
              disabled={busy !== null}
              aria-invalid={error !== null && !aboutFolder(error)}
            />
            <p className="field__help">Private repos work too, through your own git sign-in.</p>
          </div>
          <FolderField
            label="Clone into"
            name="parent"
            value={parent}
            onChange={setParent}
            help="Roundtable makes a folder named after the repo inside this one."
            disabled={busy !== null}
            invalid={error !== null && aboutFolder(error)}
          />
        </>
      )}

      {error && (
        <div className="notice notice--error" role="alert">
          <p>{error}</p>
        </div>
      )}

      <div className="actions">
        <button type="submit" className="btn btn--primary" disabled={busy !== null} aria-busy={busy !== null}>
          {busy === "clone" ? "Cloning, this can take a minute" : busy === "connect" ? "Connecting" : mode === "folder" ? "Connect" : "Clone and connect"}
        </button>
      </div>
    </form>
  );
}

function ConnectedTable({ table, leftOut, onChange }: { table: TableInfo; leftOut: string[]; onChange: () => void }) {
  return (
    <div className="panel table-card">
      <div className="table-card__body">
        <span className="table-card__name">{table.name}</span>
        <span className="path">{table.path}</span>
        <div className="chips">
          <span className="chip chip--cool">Base branch {table.baseBranch}</span>
          <span className="chip">{table.githubRepo ? `GitHub ${table.githubRepo}` : "Local only"}</span>
        </div>
        {leftOut.length > 0 && (
          <span className="step__note">
            Not in the first commit, so the AIs don’t see {leftOut.length === 1 ? "it" : "them"}: {leftOut.slice(0, 5).join(", ")}
            {leftOut.length > 5 && `, and ${leftOut.length - 5} more`}
          </span>
        )}
      </div>
      <button type="button" id="other-table" className="btn" onClick={onChange}>
        Connect a different one
      </button>
    </div>
  );
}

export function ChairStep({ chair, setChair, checks, seats, table }: { chair: ChairSeat; setChair: (c: ChairSeat) => void; checks: ChecksState; seats: SeatConfig[]; table: Pick<TableInfo, "chairSeat" | "planModel" | "checkModel"> }) {
  return (
    <fieldset className="choices">
      <legend className="visually-hidden">Pick your Chair</legend>
      {CHAIR_SEATS.map((id) => {
        const check = checks.kind === "ready" ? checks.checks.find((c) => c.id === id) : undefined;
        const missing = check?.status === "missing";
        const signedOut = check?.status === "signed-out";
        const off = seats.find((s) => s.seat === id)?.enabled === false;
        // Another Chair starts with its usual models.
        const models = table.chairSeat === id ? { plan: table.planModel, check: table.checkModel } : CHAIR_DEFAULTS[id];
        return (
          <label className="choice" key={id}>
            <input type="radio" name="chair" value={id} checked={chair === id} disabled={missing || off} onChange={() => setChair(id)} />
            <span className="choice__name">{SEAT_INFO[id].name}</span>
            <span className="choice__note">
              {missing ? "Not installed on this computer" : off ? "Turned off below" : signedOut ? "Not signed in yet. It can't plan or check until you sign in" : `Recommended. Plans with ${modelLabel(id, models.plan)}, checks with ${modelLabel(id, models.check)}`}
            </span>
          </label>
        );
      })}
    </fieldset>
  );
}

function RolesStep({ seats, setSeats }: { seats: SeatConfig[]; setSeats: (s: SeatConfig[]) => void }) {
  const update = (seat: string, patch: Partial<SeatConfig>) => setSeats(seats.map((s) => (s.seat === seat ? { ...s, ...patch } : s)));
  return (
    <div className="panel">
      <table className="roles">
        <thead>
          <tr>
            <th scope="col">Seat</th>
            <th scope="col">Role</th>
            <th scope="col">In use</th>
          </tr>
        </thead>
        <tbody>
          {seats.map((s) => (
            <tr key={s.seat}>
              <td>
                <span className="seat-name">
                  <span className="swatch" style={{ "--seat-color": `var(--seat-${s.seat})` } as CSSProperties} aria-hidden="true" />
                  {SEAT_INFO[s.seat].name}
                </span>
              </td>
              <td style={{ width: "100%" }}>
                <input
                  className="input"
                  name={`role-${s.seat}`}
                  aria-label={`Role for ${SEAT_INFO[s.seat].name}`}
                  value={s.role}
                  maxLength={200}
                  autoComplete="off"
                  onChange={(e) => update(s.seat, { role: e.target.value })}
                />
              </td>
              <td>
                <label className="toggle">
                  <input type="checkbox" checked={s.enabled} onChange={(e) => update(s.seat, { enabled: e.target.checked })} />
                  {s.enabled ? "On" : "Off"}
                </label>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Welcome() {
  const [existing, setExisting] = useState<TableInfo[]>([]);
  const [table, setTable] = useState<TableInfo | null>(null);
  const [leftOut, setLeftOut] = useState<string[]>([]);
  const [checks, setChecks] = useState<ChecksState>({ kind: "loading" });
  const [chair, setChair] = useState<ChairSeat>("claude");
  const [chairChosen, setChairChosen] = useState(false);
  const [seats, setSeats] = useState<SeatConfig[]>([]);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const loadChecks = useCallback(() => {
    api
      .checks()
      .then((list) => setChecks({ kind: "ready", checks: list }))
      .catch((err: unknown) => setChecks({ kind: "error", message: message(err) }));
  }, []);
  const runChecks = () => {
    setChecks({ kind: "loading" });
    loadChecks();
  };

  useEffect(() => {
    loadChecks();
    api
      .tables()
      .then(async (list) => {
        setExisting(list);
        // Demo mode has one made-up table: open it at once, so the board (and its Demo badge) is the first thing seen.
        const only = list.length === 1 ? list[0] : undefined;
        if (only && (await api.health().catch(() => null))?.demo) navigate(`/table/${only.id}`, { replace: true });
      })
      .catch(() => setExisting([]));
  }, [loadChecks]);

  const recheckOne = async (id: CheckId) => {
    try {
      const item = await api.check(id);
      setChecks((s) => (s.kind === "ready" ? { kind: "ready", checks: s.checks.map((c) => (c.id === id ? item : c)) } : s));
    } catch (err) {
      setChecks({ kind: "error", message: message(err) });
    }
  };

  const connected = (t: TableInfo, notCommitted: string[]) => {
    setTable(t);
    setLeftOut(notCommitted);
    setChair(t.chairSeat);
    setSeats(t.seats);
    setExisting((list) => (list.some((x) => x.id === t.id) ? list : [...list, t]));
    focusNext("#other-table");
  };

  // If the Chair's seat is missing, signed out or turned off, use one that works.
  const chairSeat = startingChair(
    chair,
    chairChosen,
    (id) => (checks.kind === "ready" ? checks.checks.find((c) => c.id === id)?.status : undefined),
    (id) => seats.find((s) => s.seat === id)?.enabled !== false,
  );

  const ready = checks.kind === "ready" ? checks.checks.filter((c) => c.status === "ok").length : 0;
  const total = checks.kind === "ready" ? checks.checks.length : 0;

  const open = async () => {
    if (!table) return;
    setSaving(true);
    setSaveError(null);
    try {
      const saved = await api.updateTable(table.id, { chairSeat, seats });
      navigate(`/table/${saved.id}`);
    } catch (err) {
      setSaveError(message(err));
      setSaving(false);
    }
  };

  const others = existing.filter((t) => t.id !== table?.id);

  return (
    <div className="page">
      <section className="intro">
        <h1>Connect a table</h1>
        <p className="lead">A table is one project. Each AI gets a seat and a job, works in its own copy, and sends back pull requests you merge.</p>
      </section>

      {others.length > 0 && !table && (
        <section className="step" aria-labelledby="your-tables">
          <div className="step__head">
            <h2 id="your-tables">Your tables</h2>
          </div>
          <ul className="table-list panels">
            {others.map((t) => (
              <li key={t.id}>
                <div className="table-card__body">
                  <span className="table-card__name">{t.name}</span>
                  <span className="path">{t.path}</span>
                  {t.folderGone && <span className="error-text">This folder isn’t there anymore. Open the table to say where it is now.</span>}
                </div>
                <button type="button" className="btn" onClick={() => navigate(`/table/${t.id}`)}>
                  Open
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="step" aria-labelledby="step-connect">
        <div className="step__head">
          <span className="step__num" aria-hidden="true">01</span>
          <h2 id="step-connect">Pick the project</h2>
        </div>
        {table ? <ConnectedTable table={table} leftOut={leftOut} onChange={() => (setTable(null), focusNext(FIRST_BOX))} /> : <ConnectStep onConnected={connected} />}
      </section>

      <section className="step" aria-labelledby="step-checks">
        <div className="step__head">
          <span className="step__num" aria-hidden="true">02</span>
          <h2 id="step-checks">Check this computer</h2>
          <div className="step__aside">
            {checks.kind === "ready" && (
              <span className="num">
                {ready} of {total} ready
              </span>
            )}
            <button type="button" className="btn btn--small" onClick={runChecks} disabled={checks.kind === "loading"}>
              Check again
            </button>
          </div>
        </div>
        <Checklist state={checks} onRecheckAll={runChecks} onRecheckOne={recheckOne} />
        <p className="step__note">You need Git, and Claude Code or Codex CLI. Roundtable only starts the official programs. It never reads your sign-ins.</p>
      </section>

      {table && (
        <>
          <section className="step" aria-labelledby="step-chair">
            <div className="step__head">
              <span className="step__num" aria-hidden="true">03</span>
              <h2 id="step-chair">Pick your Chair</h2>
            </div>
            <p className="step__note">The Chair splits goals into tasks and checks the work. Roundtable picks each task's seat by cost and past results, so the Chair doesn't favor itself. Claude and Codex are both recommended; you can change models in Settings.</p>
            <ChairStep chair={chairSeat} setChair={(c) => (setChair(c), setChairChosen(true))} checks={checks} seats={seats} table={table} />
          </section>

          <section className="step" aria-labelledby="step-roles">
            <div className="step__head">
              <span className="step__num" aria-hidden="true">04</span>
              <h2 id="step-roles">Set roles</h2>
            </div>
            <RolesStep seats={seats} setSeats={setSeats} />
          </section>

          <div className="finish">
            <button type="button" className="btn btn--primary btn--large" onClick={() => void open()} disabled={saving} aria-busy={saving}>
              {saving ? "Saving" : "Open the table"}
            </button>
            {saveError && (
              <p className="error-text" role="alert">
                {saveError}
              </p>
            )}
          </div>
        </>
      )}
    </div>
  );
}
