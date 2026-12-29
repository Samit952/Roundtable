// New task, keyboard shortcuts and table settings, backed by the real API.
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type ReactNode } from "react";
import { CHAIR_SEATS, SEAT_INFO, type ChairSeat, type Checker, type LimitRule, type SeatConfig, type TableInfo, type TaskInfo, type UpdateTableRequest } from "../../../shared/types.ts";
import { api } from "../api.ts";
import { skippedIssues } from "../lib/github-lines.ts";
import { newTaskKey, sendDraft, useDraft } from "../lib/drafts.ts";
import { cx, errorText } from "../lib/meta.ts";
import { newTask, type TaskEdits } from "../lib/taskEdits.ts";
import { useCreateTask } from "../taskMutations.ts";
import { keys } from "../useTableEvents.ts";
import { TaskForm } from "./TaskForm.tsx";
import { useSuggestedCheck } from "./NoTests.tsx";
import { NotifySettingsSection } from "./NotifySettings.tsx";
import { PowerSettingsSection } from "./PowerSettings.tsx";
import { RoutingSettingsSection } from "./RoutingSettings.tsx";
import { UsageSettingsSection } from "./UsageSettings.tsx";
import { Button, Dialog, InlineError, Kbd, Unsaved } from "./ui.tsx";

/* "+ New task": one big box, the rest under "More options" (A6). */
export function NewTaskDialog({ open, table, tasks, onClose, onCreated }: { open: boolean; table: TableInfo | undefined; tasks: TaskInfo[] | undefined; onClose: () => void; onCreated: (id: number) => void }) {
  return (
    <Dialog open={open && !!table && !!tasks} onClose={onClose} title="New task" width={600}>
      {table && tasks && <NewTaskBody table={table} tasks={tasks} onClose={onClose} onCreated={onCreated} />}
    </Dialog>
  );
}

function NewTaskBody({ table, tasks, onClose, onCreated }: { table: TableInfo; tasks: TaskInfo[]; onClose: () => void; onCreated: (id: number) => void }) {
  // The new task shows in the list at once; it opens once it's saved.
  const create = useCreateTask(table);
  const key = newTaskKey(table.id);
  const draft = useDraft<TaskEdits>(key);
  const edits = draft.value ?? {};
  return (
    <TaskForm
      table={table}
      tasks={tasks}
      edits={edits}
      onEdit={draft.set}
      busy={draft.sending}
      error={draft.error}
      onSave={() => void sendDraft(key, edits, () => create.mutateAsync(newTask(edits, tasks), { onSuccess: (t) => onCreated(t.id) }))}
      onCancel={() => {
        draft.set(undefined);
        onClose();
      }}
    />
  );
}

export function HelpDialog({ open, onClose, onTour }: { open: boolean; onClose: () => void; onTour?: () => void }) {
  const rows: [string[], string][] = [
    [["N"], "New task"],
    [["/"], "Ask the Chair"],
    [["↑", "↓"], "Move through tasks"],
    [["Esc"], "Close a panel or dialog"],
    [["?"], "This list"],
  ];
  return (
    <Dialog open={open} onClose={onClose} title="Keyboard shortcuts" width={420}>
      <ul className="divide-y divide-line">
        {rows.map(([keys, what]) => (
          <li key={what} className="flex items-center justify-between py-2.5 text-sm">
            <span className="text-ink-2">{what}</span>
            <span className="flex gap-1">
              {keys.map((k) => (
                <Kbd key={k}>{k}</Kbd>
              ))}
            </span>
          </li>
        ))}
      </ul>
      {onTour && (
        <div className="mt-4 flex items-center justify-between gap-3 border-t border-line pt-4">
          <p className="text-sm text-ink-3">New here? Five stops, about 30 seconds.</p>
          <Button size="sm" onClick={onTour}>
            Take the tour
          </Button>
        </div>
      )}
    </Dialog>
  );
}

const LIMIT_HINTS: Record<LimitRule, string> = {
  ask: "Its tasks hold, and you pick: move or wait",
  move: "Its tasks go to the seat with the most room",
  wait: "Its tasks start by themselves once it's back",
};


/* The table's settings (A6, A8): who checks, how many rounds, the check command, the Chair and its models. */
export function SettingsDialog({ open, table, onClose }: { open: boolean; table: TableInfo | undefined; onClose: () => void }) {
  return (
    <Dialog open={open && !!table} onClose={onClose} title="Table settings" width={560}>
      {table && <SettingsBody key={table.id} table={table} />}
    </Dialog>
  );
}

export function SettingsBody({ table }: { table: TableInfo }) {
  const qc = useQueryClient();
  const patchTable = {
    mutationFn: (patch: UpdateTableRequest) => api.updateTable(table.id, patch),
    onSuccess: (saved: TableInfo) => {
      qc.setQueryData(keys.table(table.id), saved);
      void qc.invalidateQueries({ queryKey: keys.tables });
    },
  };
  const save = useMutation(patchTable);
  const saveText = useMutation(patchTable); // its errors show under the box itself
  const { data: suggested } = useSuggestedCheck(table);
  const seg = (active: boolean) => cx("h-9 flex-1 rounded px-3 text-sm font-medium transition-colors", active ? "bg-raised text-ink shadow-[var(--shadow)]" : "text-ink-3 hover:text-ink-2");

  return (
    <div className="space-y-5 text-sm">
      <Row label="The Chair" hint="Plans and checks the work. Claude and Codex are both recommended">
        <Segmented label="The Chair" value={table.chairSeat} options={CHAIR_SEATS.map((s) => [s, SEAT_INFO[s].name] as const)} seg={seg} onChange={(v) => save.mutate({ chairSeat: v as ChairSeat })} />
      </Row>
      <Row label="Checked by" hint="Who reviews each round">
        <Segmented
          label="Checked by"
          value={table.checker}
          options={[
            ["chair", "The Chair"],
            ["me", "Me"],
          ]}
          seg={seg}
          onChange={(v) => save.mutate({ checker: v as Checker })}
        />
      </Row>
      {/* It merges pull requests on GitHub, so it means nothing in a project without them. */}
      {table.githubRepo && (
        <Row label="Auto-merge" hint={table.autoMerge ? "Merges once the check passed, GitHub's checks are green and it merges cleanly" : "You merge every pull request yourself"}>
          <Segmented
            label="Auto-merge"
            value={table.autoMerge ? "on" : "off"}
            options={[
              ["off", "Off"],
              ["on", "On"],
            ]}
            seg={seg}
            onChange={(v) => save.mutate({ autoMerge: v === "on" })}
          />
        </Row>
      )}
      {table.githubRepo && (
        <Row
          label="GitHub Issues"
          hint={table.issuesSync ? `Each new task gets an issue on ${table.githubRepo} with its title and details, and issues labeled roundtable become tasks` : "Off, so tasks stay in Roundtable. On, each new task's title and details become an issue on GitHub"}
        >
          <Segmented
            label="GitHub Issues"
            value={table.issuesSync ? "on" : "off"}
            options={[
              ["off", "Off"],
              ["on", "On"],
            ]}
            seg={seg}
            onChange={(v) => save.mutate({ issuesSync: v === "on" })}
          />
        </Row>
      )}
      {table.githubRepo && table.issuesSync && <IssuesSyncRow table={table} />}
      <Row label="When a seat runs out" hint={LIMIT_HINTS[table.limitFallback]}>
        <Segmented
          label="When a seat runs out"
          value={table.limitFallback}
          options={[
            ["ask", "Ask me"],
            ["move", "Move it"],
            ["wait", "Wait"],
          ]}
          seg={seg}
          onChange={(v) => save.mutate({ limitFallback: v as LimitRule })}
        />
      </Row>
      <Row
        label="Claude's project settings"
        hint={
          table.claudeProject
            ? "Claude loads this project's hooks, MCP servers and permissions. They can start programs without asking, so only for a project you trust"
            : "Hooks, MCP servers and permissions that come with this project stay off. Your own Claude settings always count"
        }
      >
        <Segmented
          label="Claude's project settings"
          value={table.claudeProject ? "on" : "off"}
          options={[
            ["off", "Off"],
            ["on", "On"],
          ]}
          seg={seg}
          onChange={(v) => save.mutate({ claudeProject: v === "on" })}
        />
      </Row>
      <Row label="Rounds before it asks you" hint="Then the task moves to Needs you">
        <Segmented label="Rounds" value={String(table.maxRounds)} options={[1, 2, 3, 4, 5].map((n) => [String(n), String(n)] as const)} seg={seg} onChange={(v) => save.mutate({ maxRounds: Number(v) })} />
      </Row>
      <TextRow
        id="base-branch"
        label="Base branch"
        hint="New tasks start from it, and their pull requests go into it. Open pull requests keep the one they have."
        tableId={table.id}
        value={table.baseBranch}
        onSave={async (v) => v && (await saveText.mutateAsync({ baseBranch: v }))}
      />
      <TextRow
        id="check-command"
        label="Check command"
        hint="Your tests, run in the task's folder after every run. Costs no AI usage. On Windows it runs in cmd: join commands with &&."
        tableId={table.id}
        value={table.checkCommand ?? ""}
        placeholder="For example npm.cmd run check"
        onSave={(v) => saveText.mutateAsync({ checkCommand: v || null })}
      />
      {!table.checkCommand && (
        <div className="-mt-2 flex flex-wrap items-center gap-2 text-xs text-attention">
          <span>None set, so no tests run.</span>
          {suggested && (
            <Button size="sm" disabled={save.isPending} onClick={() => save.mutate({ checkCommand: suggested })}>
              Use {suggested}
            </Button>
          )}
        </div>
      )}
      {table.checkCommand && (
        <Row label="Install packages first" hint={table.installFirst ? "Before the check command, when they are missing or changed" : "The check command has to do it when the project needs packages"}>
          <Segmented
            label="Install packages first"
            value={table.installFirst ? "on" : "off"}
            options={[
              ["off", "Off"],
              ["on", "On"],
            ]}
            seg={seg}
            onChange={(v) => save.mutate({ installFirst: v === "on" })}
          />
        </Row>
      )}
      {save.error && <InlineError>{errorText(save.error)}</InlineError>}
      <SeatRoles table={table} onSave={(s, role) => saveText.mutateAsync({ seats: [{ seat: s.seat, enabled: s.enabled, role }] })} />
      <RoutingSettingsSection table={table} seg={seg} />
      <UsageSettingsSection />
      <NotifySettingsSection />
      <PowerSettingsSection />
    </div>
  );
}

/** What each seat is for. The Chair and the router go by it. */
export function SeatRoles({ table, onSave }: { table: TableInfo; onSave: (seat: SeatConfig, role: string) => Promise<unknown> }) {
  return (
    <section aria-labelledby="seat-roles" className="space-y-3">
      <div>
        <h3 id="seat-roles" className="font-medium text-ink">
          Roles
        </h3>
        <p className="text-xs text-ink-3">What each AI is for at this table. The Chair goes by it. Turn an AI on or off on its card.</p>
      </div>
      {table.seats.map((s) => (
        <TextRow key={s.seat} id={`role-${s.seat}`} label={SEAT_INFO[s.seat].name} tableId={table.id} value={s.role} placeholder={SEAT_INFO[s.seat].defaultRole} mono={false} onSave={(v) => onSave(s, v)} />
      ))}
    </section>
  );
}

/** A one-line setting that is typed and then saved. Until you type, it shows the saved value, also when that changes. */
function TextRow({ id, label, hint, tableId, value, placeholder, mono = true, onSave }: { id: string; label: string; hint?: string; tableId: number; value: string; placeholder?: string; mono?: boolean; onSave: (v: string) => Promise<unknown> }) {
  const key = `${id}:${tableId}`;
  const draft = useDraft<{ text: string }>(key);
  const text = draft.value?.text ?? value;
  const dirty = text.trim() !== value;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (dirty && draft.value) void sendDraft(key, draft.value, (d) => onSave(d.text.trim()));
      }}
    >
      <label htmlFor={id} className="font-medium text-ink">
        {label}
      </label>
      {hint && <p className="text-xs text-ink-3">{hint}</p>}
      <div className={cx("flex gap-2", hint ? "mt-2" : "mt-1")}>
        <input
          id={id}
          value={text}
          placeholder={placeholder}
          spellCheck={!mono}
          onChange={(e) => draft.set(e.target.value === value ? undefined : { text: e.target.value })}
          className={cx("h-10 min-w-0 flex-1 rounded-md border border-line bg-raised px-3 text-sm text-ink placeholder:text-ink-3", mono && "font-mono")}
        />
        <Button type="submit" disabled={!dirty || draft.sending}>
          {draft.sending ? "Saving" : "Save"}
        </Button>
      </div>
      {dirty && !draft.sending && !draft.error && <Unsaved onUndo={() => draft.set(undefined)} />}
      {draft.error && <InlineError>{draft.error}</InlineError>}
    </form>
  );
}

function Segmented({
  label,
  value,
  options,
  seg,
  disabled = false,
  onChange,
}: {
  label: string;
  value: string;
  options: readonly (readonly [string, string])[];
  seg: (active: boolean) => string;
  disabled?: boolean;
  onChange: (v: string) => void;
}) {
  return (
    <div className={cx("flex rounded-md bg-sunken p-1", disabled && "opacity-50")} role="radiogroup" aria-label={label}>
      {options.map(([v, l]) => (
        <button key={v} type="button" role="radio" aria-checked={value === v} disabled={disabled} className={seg(value === v)} onClick={() => value !== v && onChange(v)}>
          {l}
        </button>
      ))}
    </div>
  );
}

function Row({ label, hint, children }: { label: string; hint: string; children: ReactNode }) {
  return (
    <div className="grid items-center gap-2 sm:grid-cols-[1fr_auto]">
      <div>
        <p className="font-medium text-ink">{label}</p>
        <p className="text-xs text-ink-3">{hint}</p>
      </div>
      <div className="sm:min-w-64">{children}</div>
    </div>
  );
}

/** "Sync now" and the last sync problem, under the GitHub Issues switch. */
function IssuesSyncRow({ table }: { table: TableInfo }) {
  const qc = useQueryClient();
  const sync = useMutation({
    mutationFn: () => api.syncIssues(table.id),
    onSuccess: (saved) => {
      qc.setQueryData(keys.table(table.id), saved);
      void qc.invalidateQueries({ queryKey: keys.tasks(table.id) });
    },
  });
  return (
    <div className="-mt-2 space-y-2">
      <div className="flex flex-wrap items-center gap-3 text-xs text-ink-3">
        <span>Checks GitHub every 3 minutes. Add a seat:claude, seat:agy or seat:codex label and the task starts by itself.</span>
        <Button size="sm" variant="ghost" disabled={sync.isPending} onClick={() => sync.mutate()}>
          {sync.isPending ? "Syncing" : "Sync now"}
        </Button>
      </div>
      {sync.error ? <InlineError>{errorText(sync.error)}</InlineError> : table.issuesError && <InlineError>Issues sync didn't work last time: {table.issuesError}</InlineError>}
      {skippedIssues(table.issuesSkipped ?? 0) && <p className="text-xs text-ink-3">{skippedIssues(table.issuesSkipped ?? 0)}</p>}
    </div>
  );
}
