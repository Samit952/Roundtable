// Sleep and wake in the settings dialog (A13). Roundtable keeps the computer
// awake on idle while seats work, picks runs back up after a sleep or a
// restart, and explains the one thing it can't change: what closing the lid does.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { PowerSettings } from "../../../shared/types.ts";
import { api } from "../api.ts";
import { cx, errorText } from "../lib/meta.ts";
import { keys } from "../useTableEvents.ts";
import { InlineError } from "./ui.tsx";

export function PowerSettingsSection() {
  const settings = useQuery({ queryKey: keys.power, queryFn: api.power });
  return (
    <section aria-label="Sleep and wake" className="space-y-3 border-t border-line pt-4">
      {settings.error && <InlineError>Couldn't load the sleep settings.</InlineError>}
      {settings.data && <PowerForm saved={settings.data} />}
    </section>
  );
}

export function powerStatus(saved: PowerSettings): string {
  if (!saved.supported) return "This computer can't be kept awake from Roundtable.";
  if (!saved.keepAwake) return "Off. The computer may sleep while seats work; their runs pick back up when it wakes.";
  if (saved.failed) return "On, but it isn't working: the helper program was blocked or stopped, so the computer may sleep. Turn this off and on to try again.";
  return saved.active ? "On, and holding the computer awake now while seats work." : "On. Holds the computer awake only while a task is Working or Checking.";
}

function PowerForm({ saved }: { saved: PowerSettings }) {
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: api.savePower,
    onSuccess: (s) => qc.setQueryData(keys.power, s),
  });
  const status = powerStatus(saved);
  return (
    <div className="space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="font-medium text-ink">Keep awake while working</p>
          <p className="text-xs text-ink-3">{status}</p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={saved.keepAwake}
          aria-label="Keep awake while working"
          disabled={!saved.supported}
          aria-disabled={save.isPending || undefined}
          onClick={() => !save.isPending && save.mutate({ keepAwake: !saved.keepAwake })}
          className={cx("relative mt-0.5 h-5 w-9 shrink-0 rounded-full transition-colors disabled:opacity-50", saved.keepAwake ? "bg-invert" : "bg-line-strong")}
        >
          <span className={cx("absolute top-0.5 left-0.5 size-4 rounded-full bg-surface transition-transform duration-200", saved.keepAwake && "translate-x-4")} />
        </button>
      </div>
      {save.error && <InlineError>{errorText(save.error)}</InlineError>}
      <div className="space-y-1.5 rounded-md border border-line bg-raised p-3 text-xs text-ink-2">
        <p className="font-medium text-ink">Closing the lid</p>
        <p>Closing a laptop's lid still puts it to sleep if Windows is set to. To keep seats working with the lid closed while it's plugged in:</p>
        <ol className="list-decimal space-y-1 pl-4">
          <li>
            Open <span className="text-ink">Control Panel</span>, then <span className="text-ink">Power Options</span>.
          </li>
          <li>
            Click <span className="text-ink">Choose what closing the lid does</span>.
          </li>
          <li>
            Next to <span className="text-ink">When I close the lid</span>, set <span className="text-ink">Plugged in</span> to <span className="text-ink">Do nothing</span>, and save.
          </li>
        </ol>
        <p className="text-ink-3">If it sleeps anyway, runs that were going pick up where they left off when it wakes, and after a restart of Roundtable.</p>
      </div>
    </div>
  );
}
