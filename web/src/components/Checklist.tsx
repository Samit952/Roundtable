import { useState } from "react";
import { CHECK_IDS, type CheckId, type CheckItem, type CheckStatus } from "../../../shared/types.ts";
import { canDoWithout } from "../lib/seats.ts";

export type ChecksState = { kind: "loading" } | { kind: "error"; message: string } | { kind: "ready"; checks: CheckItem[] };

const STATUS_WORDS: Record<CheckStatus, string> = {
  ok: "Ready",
  missing: "Missing",
  "signed-out": "Not signed in",
  setup: "Needs one more step",
  unknown: "Can't tell",
};

function StatusIcon({ status }: { status: CheckStatus }) {
  const common = { viewBox: "0 0 16 16", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round" as const };
  if (status === "ok") return <svg {...common} aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" strokeLinejoin="round" /></svg>;
  if (status === "missing") return <svg {...common} aria-hidden="true"><path d="M4.5 4.5l7 7M11.5 4.5l-7 7" /></svg>;
  if (status === "signed-out" || status === "setup") return <svg {...common} aria-hidden="true"><path d="M8 3.5v5.5M8 12.2v.3" /></svg>;
  return <svg {...common} aria-hidden="true"><path d="M6 6.2a2 2 0 113 1.7c-.6.4-1 .8-1 1.6M8 12.2v.3" /></svg>;
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="btn btn--small"
      aria-label={`Copy the fix for ${label}`}
      onClick={() => {
        void navigator.clipboard
          .writeText(text)
          .then(() => {
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1600);
          })
          .catch(() => setCopied(false));
      }}
    >
      {copied ? "Copied" : "Copy"}
    </button>
  );
}

function CheckRow({ item, optional, busy, onRecheck }: { item: CheckItem; optional: boolean; busy: boolean; onRecheck: () => void }) {
  const needsFix = item.status !== "ok" && item.fix;
  return (
    <li className="check" data-status={item.status} data-optional={optional} aria-busy={busy}>
      <span className="check__mark" role="img" aria-label={STATUS_WORDS[item.status]}>
        <StatusIcon status={item.status} />
      </span>
      <div className="check__body">
        <div className="check__title">
          <span>{item.label}</span>
          {optional && <span className="check__optional">optional</span>}
          {item.version && <span className="check__version">v{item.version}</span>}
        </div>
        <p className="check__detail">{item.detail}</p>
        {needsFix &&
          (item.fixIsCommand ? (
            <div className="fix">
              <code>{item.fix}</code>
              <CopyButton text={item.fix ?? ""} label={item.label} />
            </div>
          ) : (
            <p className="fix__text">{item.fix}</p>
          ))}
      </div>
      {item.status !== "ok" && (
        <div className="check__actions">
          <button type="button" className="btn btn--small" onClick={onRecheck} disabled={busy} aria-busy={busy}>
            {busy ? "Checking" : "Check again"}
          </button>
        </div>
      )}
    </li>
  );
}

function SkeletonRow() {
  return (
    <li className="check" aria-busy="true">
      <span className="check__mark skeleton-mark" />
      <div className="check__body">
        <span className="skeleton skeleton--title" />
        <span className="skeleton skeleton--line" />
      </div>
    </li>
  );
}

export function Checklist({
  state,
  onRecheckAll,
  onRecheckOne,
}: {
  state: ChecksState;
  onRecheckAll: () => void;
  onRecheckOne: (id: CheckId) => Promise<void>;
}) {
  const [busy, setBusy] = useState<Set<CheckId>>(new Set());

  const recheck = async (id: CheckId) => {
    setBusy((b) => new Set(b).add(id));
    try {
      await onRecheckOne(id);
    } finally {
      setBusy((b) => {
        const n = new Set(b);
        n.delete(id);
        return n;
      });
    }
  };

  if (state.kind === "error") {
    return (
      <div className="notice notice--error" role="alert">
        <p>The checks couldn’t run: {state.message}</p>
        <div className="actions">
          <button type="button" className="btn" onClick={onRecheckAll}>
            Try again
          </button>
        </div>
      </div>
    );
  }

  return (
    <ul className="checks panels" aria-label="Setup checklist" aria-live="polite">
      {state.kind === "loading"
        ? CHECK_IDS.map((id) => <SkeletonRow key={id} />)
        : state.checks.map((item) => <CheckRow key={item.id} item={item} optional={canDoWithout(item, state.checks)} busy={busy.has(item.id)} onRecheck={() => void recheck(item.id)} />)}
    </ul>
  );
}
