// Usage settings in the table settings dialog (A10). They hold for every table:
// a seat's usage belongs to its AI account, not to a table.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { SEAT_IDS, SEAT_INFO, type SeatId, type UsageSettings } from "../../../shared/types.ts";
import { api } from "../api.ts";
import { sendDraft, useDraft } from "../lib/drafts.ts";
import { focusNext } from "../lib/focus.ts";
import { errorText } from "../lib/meta.ts";
import { keys } from "../useTableEvents.ts";
import { Button, InlineError, Unsaved } from "./ui.tsx";

/** "75, 90" → [75, 90]; null when it doesn't read as levels from 1 to 100. */
export function parseLevels(text: string): number[] | null {
  const parts = text
    .split(/[\s,;%]+/)
    .map((p) => p.trim())
    .filter(Boolean);
  const nums = parts.map(Number);
  if (nums.some((n) => !Number.isInteger(n) || n < 1 || n > 100) || nums.length > 6) return null;
  return [...new Set(nums)].sort((a, b) => a - b);
}

const inputClass = "h-9 rounded-md border border-line bg-raised px-3 text-sm text-ink tabular placeholder:text-ink-3";

export function UsageSettingsSection() {
  const settings = useQuery({ queryKey: keys.usageSettings, queryFn: api.usageSettings });
  return (
    <section aria-label="Usage alerts" className="space-y-3 border-t border-line pt-4">
      <div>
        <p className="font-medium text-ink">Usage alerts</p>
        <p className="text-xs text-ink-3">The same for every table: usage belongs to each AI account.</p>
      </div>
      {settings.error && <InlineError>Couldn't load the usage settings.</InlineError>}
      {settings.data && <UsageForm saved={settings.data} />}
      <BridgeRow />
    </section>
  );
}

function UsageForm({ saved }: { saved: UsageSettings }) {
  const qc = useQueryClient();
  // Only the boxes you typed in; the others follow what is saved, also from another tab.
  const draft = useDraft<{ stopAt?: string; levels?: Partial<Record<SeatId, string>> }>("usage-settings");
  const typed = draft.value ?? {};
  const stopAt = typed.stopAt ?? String(saved.stopAt);
  const levels = Object.fromEntries(SEAT_IDS.map((s) => [s, typed.levels?.[s] ?? saved.alertLevels[s].join(", ")])) as Record<SeatId, string>;
  const save = useMutation({
    mutationFn: api.saveUsageSettings,
    onSuccess: (s) => {
      qc.setQueryData(keys.usageSettings, s);
      void qc.invalidateQueries({ queryKey: keys.usage });
    },
  });
  const stop = Number(stopAt);
  const stopOk = Number.isInteger(stop) && stop >= 1 && stop <= 100;
  const parsed = Object.fromEntries(SEAT_IDS.map((s) => [s, parseLevels(levels[s])])) as Record<SeatId, number[] | null>;
  const bad = SEAT_IDS.find((s) => parsed[s] === null);
  const dirty = stop !== saved.stopAt || SEAT_IDS.some((s) => (parsed[s] ?? []).join() !== saved.alertLevels[s].join());

  return (
    <form
      className="space-y-2.5"
      onSubmit={(e) => {
        e.preventDefault();
        if (!dirty || !stopOk || bad) return;
        void sendDraft("usage-settings", typed, () => save.mutateAsync({ stopAt: stop, alertLevels: parsed as Record<SeatId, number[]> }));
      }}
    >
      {SEAT_IDS.map((s) => (
        <div key={s} className="grid items-center gap-2 sm:grid-cols-[1fr_auto]">
          <label htmlFor={`levels-${s}`} className="text-ink-2">
            {SEAT_INFO[s].name} <span className="text-xs text-ink-3">alert at, in %</span>
          </label>
          <input id={`levels-${s}`} value={levels[s]} placeholder="75, 90" onChange={(e) => draft.set({ ...typed, levels: { ...typed.levels, [s]: e.target.value } })} className={`${inputClass} sm:w-40`} aria-invalid={parsed[s] === null} />
        </div>
      ))}
      <div className="grid items-center gap-2 sm:grid-cols-[1fr_auto]">
        <label htmlFor="stop-at" className="text-ink-2">
          Stop assigning at <span className="text-xs text-ink-3">The Chair gives a seat this full nothing new</span>
        </label>
        <div className="flex items-center gap-1.5 sm:w-40">
          <input id="stop-at" inputMode="numeric" value={stopAt} onChange={(e) => draft.set({ ...typed, stopAt: e.target.value })} className={`${inputClass} w-full`} aria-invalid={!stopOk} />
          <span className="text-ink-3">%</span>
        </div>
      </div>
      <div className="flex items-center gap-3">
        <Button type="submit" size="sm" disabled={!dirty || !stopOk || !!bad || draft.sending}>
          {draft.sending ? "Saving" : "Save usage settings"}
        </Button>
        {(dirty || bad || !stopOk) && !draft.sending && <Unsaved onUndo={() => draft.set(undefined)} />}
        {bad && <span className="text-xs text-danger">Use whole numbers from 1 to 100, like 75, 90.</span>}
        {!stopOk && !bad && <span className="text-xs text-danger">Stop assigning at takes a number from 1 to 100.</span>}
      </div>
      {draft.error && <InlineError>{draft.error}</InlineError>}
    </form>
  );
}

/**
 * The opt-in Claude Code usage bridge. Turning it on changes Claude Code's own
 * settings file, so it explains what changes and asks first.
 */
function BridgeRow() {
  const qc = useQueryClient();
  const bridge = useQuery({ queryKey: keys.usageBridge, queryFn: api.usageBridge, retry: false });
  const [asking, setAsking] = useState(false);
  const set = useMutation({
    mutationFn: (on: boolean) => api.setUsageBridge(on),
    onSuccess: (info) => {
      setAsking(false);
      qc.setQueryData(keys.usageBridge, info);
      focusNext("#usage-bridge");
    },
  });
  const ask = (on: boolean) => {
    setAsking(on);
    focusNext(on ? "#usage-bridge-cancel" : "#usage-bridge");
  };
  if (bridge.error) return null;
  const info = bridge.data;
  return (
    <div className="space-y-2 rounded-md border border-line bg-raised p-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="font-medium text-ink">Claude usage between runs</p>
          <p className="text-xs text-ink-3">
            {info?.installed
              ? "On. Claude Code's status line saves its 5-hour and weekly numbers for Roundtable, also when you use Claude Code yourself."
              : "Off. Claude Code's meters update after each Roundtable run."}
          </p>
        </div>
        {info && !asking && (
          <Button id="usage-bridge" size="sm" variant={info.installed ? "ghost" : "secondary"} disabled={set.isPending} onClick={() => (info.installed ? set.mutate(false) : ask(true))}>
            {info.installed ? "Turn off" : "Turn on"}
          </Button>
        )}
      </div>
      {info && asking && (
        <div className="anim-fade-up space-y-2 text-xs text-ink-2">
          <p>
            This changes the <code className="font-mono">statusLine</code> setting in <code className="font-mono break-all">{info.settingsPath}</code>. Roundtable copies the file next to itself first, and removes the copy when you turn this off.
            {info.previousCommand ? " Your current status line keeps working: it runs right after Roundtable's step." : ""} Nothing else in the file changes, and Claude Code's login is never read.
            Turn it off here any time to put the old status line back.
          </p>
          <div className="flex gap-2">
            <Button size="sm" variant="primary" disabled={set.isPending} onClick={() => set.mutate(true)}>
              {set.isPending ? "Turning on" : "Change the file"}
            </Button>
            <Button id="usage-bridge-cancel" size="sm" variant="ghost" onClick={() => ask(false)}>
              Cancel
            </Button>
          </div>
        </div>
      )}
      {info?.installed && info.backupPath && <p className="text-xs text-ink-3 break-all">Backup: {info.backupPath}</p>}
      {set.error && <InlineError>{errorText(set.error)}</InlineError>}
    </div>
  );
}
