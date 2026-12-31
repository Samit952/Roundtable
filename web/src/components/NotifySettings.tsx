// Phone notifications in the settings dialog (A11): ntfy, a free app for
// Android and iPhone. Subscribe by scanning the QR code, send a test, and pick
// which events push. Like the usage settings, they hold for every table.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy } from "lucide-react";
import { useMemo, useState } from "react";
import { NOTIFY_EVENTS, type NotifyEvent, type NotifySettings } from "../../../shared/types.ts";
import { api } from "../api.ts";
import { copyLabel, useCopy } from "../lib/copy.ts";
import { sendDraft, useDraft } from "../lib/drafts.ts";
import { focusNext } from "../lib/focus.ts";
import { cx, errorText } from "../lib/meta.ts";
import { makeQr, qrPath } from "../lib/qr.ts";
import { keys } from "../useTableEvents.ts";
import { Button, InlineError, Unsaved } from "./ui.tsx";

export const NOTIFY_LABELS: Record<NotifyEvent, string> = {
  pr_ready: "A pull request is ready to merge, or got new work",
  needs_you: "A task needs you",
  task_failed: "A task failed",
  plan_done: "Every task in a plan is done",
  usage_alert: "A usage alert",
  seat_out: "A seat is out of usage",
};

const inputClass = "h-9 rounded-md border border-line bg-raised px-3 text-sm text-ink placeholder:text-ink-3";

export function NotifySettingsSection() {
  const settings = useQuery({ queryKey: keys.notify, queryFn: api.notify });
  return (
    <section aria-label="Phone notifications" className="space-y-3 border-t border-line pt-4">
      {settings.error && <InlineError>Couldn't load the notification settings.</InlineError>}
      {settings.data && <NotifyForm saved={settings.data} />}
    </section>
  );
}

function NotifyForm({ saved }: { saved: NotifySettings }) {
  const qc = useQueryClient();
  const server = useDraft<{ url: string }>("ntfy-server");
  const typed = server.value?.url ?? saved.server;
  const [confirmTopic, setConfirmTopic] = useState(false);
  const [tested, setTested] = useState(false);
  const { state: copied, copy } = useCopy();
  const save = useMutation({
    mutationFn: api.saveNotify,
    onSuccess: (s) => {
      qc.setQueryData(keys.notify, s);
      setConfirmTopic(false);
      setTested(false);
    },
  });
  const saveServer = useMutation({ mutationFn: api.saveNotify, onSuccess: (s) => (qc.setQueryData(keys.notify, s), setTested(false)) }); // its error shows under the box itself
  const askTopic = (on: boolean) => {
    setConfirmTopic(on);
    focusNext(on ? "#new-topic-cancel" : "#new-topic");
  };
  const test = useMutation({
    mutationFn: api.testNotify,
    onSuccess: (s) => {
      qc.setQueryData(keys.notify, s);
      setTested(true);
    },
    onError: () => {
      setTested(false);
      void qc.invalidateQueries({ queryKey: keys.notify });
    },
  });
  const qr = useMemo(() => makeQr(saved.subscribeUrl), [saved.subscribeUrl]);

  return (
    <div className="space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="font-medium text-ink">Phone notifications</p>
          <p className="text-xs text-ink-3">
            Through ntfy, a free app for Android and iPhone. {saved.on ? "On for every table." : "Off. Subscribe on your phone first, then turn them on."}
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={saved.on}
          aria-label="Phone notifications"
          aria-disabled={save.isPending || undefined}
          onClick={() => !save.isPending && save.mutate({ on: !saved.on })}
          className={cx("relative mt-0.5 h-5 w-9 shrink-0 rounded-full transition-colors", saved.on ? "bg-invert" : "bg-line-strong")}
        >
          <span className={cx("absolute top-0.5 left-0.5 size-4 rounded-full bg-surface transition-transform duration-200", saved.on && "translate-x-4")} />
        </button>
      </div>

      <div className="flex flex-col gap-3 rounded-md border border-line bg-raised p-3 sm:flex-row">
        {qr && (
          <svg
            viewBox={`0 0 ${qr.length + 8} ${qr.length + 8}`}
            className="size-36 shrink-0 self-center rounded-sm"
            role="img"
            aria-label="QR code that opens your Roundtable topic in ntfy"
            shapeRendering="crispEdges"
          >
            <rect width="100%" height="100%" fill="#fff" />
            <path d={qrPath(qr)} fill="#000" />
          </svg>
        )}
        <div className="min-w-0 space-y-2 text-xs text-ink-2">
          <ol className="list-decimal space-y-1 pl-4">
            <li>Install ntfy on your phone.</li>
            <li>Scan the code, or in ntfy add this topic{saved.server === "https://ntfy.sh" ? "" : " on your server"}.</li>
            <li>Press Send test and wait for the buzz.</li>
          </ol>
          <div className="flex items-center gap-1.5">
            <code className="min-w-0 flex-1 truncate rounded bg-surface px-2 py-1 font-mono text-ink" title={saved.subscribeUrl}>
              {saved.subscribeUrl}
            </code>
            <Button
              size="sm"
              variant="ghost"
              icon={copied === "copied" ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
              onClick={() => copy(saved.topic)}
            >
              {copyLabel(copied, "Copy topic")}
            </Button>
          </div>
          <p className="text-ink-3">Anyone who knows the topic can read your pushes, so keep it to yourself.</p>
          {confirmTopic ? (
            <div className="flex flex-wrap items-center gap-2">
              <span>Your phone stops getting pushes until you subscribe to the new one.</span>
              <Button size="sm" variant="primary" disabled={save.isPending} onClick={() => save.mutate({ newTopic: true }, { onSuccess: () => focusNext("#new-topic") })}>
                Make a new topic
              </Button>
              <Button id="new-topic-cancel" size="sm" variant="ghost" onClick={() => askTopic(false)}>
                Cancel
              </Button>
            </div>
          ) : (
            <button type="button" id="new-topic" className="text-ink-2 hover:text-ink hover:underline" onClick={() => askTopic(true)}>
              New topic
            </button>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Button size="sm" variant="secondary" disabled={test.isPending} onClick={() => test.mutate()}>
          {test.isPending ? "Sending" : "Send test"}
        </Button>
        {tested && !test.isPending && <span className="text-xs text-ink-2">Sent. Check your phone.</span>}
      </div>
      {test.error && <InlineError>{errorText(test.error)}</InlineError>}
      {!test.error && saved.lastError && <InlineError>The last push didn't go out: {saved.lastError}</InlineError>}

      <fieldset className="space-y-1.5">
        <legend className="mb-1 text-ink-2">Push me when</legend>
        {NOTIFY_EVENTS.map((e) => (
          <label key={e} className="flex items-center gap-2 text-sm text-ink">
            <input type="checkbox" checked={saved.events[e]} aria-disabled={save.isPending || undefined} onChange={(ev) => !save.isPending && save.mutate({ events: { [e]: ev.target.checked } })} />
            {NOTIFY_LABELS[e]}
          </label>
        ))}
      </fieldset>

      <form
        className="grid items-center gap-2 sm:grid-cols-[1fr_auto]"
        onSubmit={(e) => {
          e.preventDefault();
          if (server.value && typed.trim() !== saved.server) void sendDraft("ntfy-server", server.value, (s) => saveServer.mutateAsync({ server: s.url.trim() }));
        }}
      >
        <label htmlFor="ntfy-server" className="text-ink-2">
          ntfy server <span className="text-xs text-ink-3">Change it only if you run your own</span>
        </label>
        <div className="flex gap-2">
          <input id="ntfy-server" value={typed} spellCheck={false} onChange={(e) => server.set(e.target.value === saved.server ? undefined : { url: e.target.value })} className={`${inputClass} sm:w-56`} />
          <Button type="submit" size="sm" disabled={typed.trim() === saved.server || server.sending}>
            Save
          </Button>
        </div>
        {typed.trim() !== saved.server && !server.sending && <Unsaved onUndo={() => server.set(undefined)} />}
        {server.error && <InlineError>{server.error}</InlineError>}
      </form>
      {save.error && <InlineError>{errorText(save.error)}</InlineError>}
    </div>
  );
}
