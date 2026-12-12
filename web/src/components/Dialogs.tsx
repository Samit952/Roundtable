// New task, keyboard shortcuts and table settings (prototype/src/components/Dialogs.tsx),
// backed by the real API.
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { CHAIR_SEATS, PLAN_MODELS, SEAT_INFO, type ChairSeat, type Checker, type LimitRule, type PlanModel, type TableInfo, type TaskInfo, type UpdateTableRequest } from "../../../shared/types.ts";
import { api } from "../api.ts";
import { cx, errorText } from "../lib/meta.ts";
import { useCreateTask } from "../taskMutations.ts";
import { keys } from "../useTableEvents.ts";
import { TaskForm } from "./TaskForm.tsx";
import { NotifySettingsSection } from "./NotifySettings.tsx";
import { PowerSettingsSection } from "./PowerSettings.tsx";
import { UsageSettingsSection } from "./UsageSettings.tsx";
import { Button, Dialog, InlineError, Kbd } from "./ui.tsx";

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
  return (
    <TaskForm
      table={table}
      tasks={tasks}
      busy={create.isPending}
      error={create.error ? errorText(create.error) : null}
      onSave={(d) => create.mutate(d, { onSuccess: (t) => onCreated(t.id) })}
      onCancel={onClose}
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

const MODEL_NAMES: Record<PlanModel, string> = { haiku: "Haiku", sonnet: "Sonnet", opus: "Opus" };

/* The table's settings (A6, A8): who checks, how many rounds, the check command, the Chair and its models. */
export function SettingsDialog({ open, table, onClose }: { open: boolean; table: TableInfo | undefined; onClose: () => void }) {
  return (
    <Dialog open={open && !!table} onClose={onClose} title="Table settings" width={560}>
      {table && <SettingsBody key={table.id} table={table} />}
    </Dialog>
  );
}

function SettingsBody({ table }: { table: TableInfo }) {
  const qc = useQueryClient();
  const [command, setCommand] = useState(table.checkCommand ?? "");
  const save = useMutation({
    mutationFn: (patch: UpdateTableRequest) => api.updateTable(table.id, patch),
    onSuccess: (saved) => {
      qc.setQueryData(keys.table(table.id), saved);
      void qc.invalidateQueries({ queryKey: keys.tables });
    },
  });
  const dirty = command.trim() !== (table.checkCommand ?? "");
  const seg = (active: boolean) => cx("h-9 flex-1 rounded px-3 text-sm font-medium transition-colors", active ? "bg-raised text-ink shadow-[var(--shadow)]" : "text-ink-3 hover:text-ink-2");
  const planModel = (PLAN_MODELS as readonly string[]).includes(table.planModel) ? (table.planModel as PlanModel) : "haiku";
  const checkModel = (PLAN_MODELS as readonly string[]).includes(table.checkModel) ? (table.checkModel as PlanModel) : "sonnet";

  return (
    <div className="space-y-5 text-sm">
      <Row label="The Chair" hint="Plans the work and checks it">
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
      {table.githubRepo && (
        <Row
          label="GitHub Issues"
          hint={table.issuesSync ? `Each new task gets an issue on ${table.githubRepo}, and issues labeled roundtable become tasks` : "Tasks stay in Roundtable only"}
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
      <Row label="Rounds before it asks you" hint="Then the task moves to Needs you">
        <Segmented label="Rounds" value={String(table.maxRounds)} options={[1, 2, 3, 4, 5].map((n) => [String(n), String(n)] as const)} seg={seg} onChange={(v) => save.mutate({ maxRounds: Number(v) })} />
      </Row>
      {table.chairSeat === "claude" && (
        <>
          <Row label="Plans with" hint="The cheapest good model is enough">
            <Segmented label="Plans with" value={planModel} options={PLAN_MODELS.map((m) => [m, MODEL_NAMES[m]] as const)} seg={seg} onChange={(v) => save.mutate({ planModel: v as PlanModel })} />
          </Row>
          <Row label="Checks with" hint={table.checker === "me" ? "Not used while you check" : "Stronger than planning"}>
            <Segmented label="Checks with" value={checkModel} options={PLAN_MODELS.map((m) => [m, MODEL_NAMES[m]] as const)} seg={seg} disabled={table.checker === "me"} onChange={(v) => save.mutate({ checkModel: v as PlanModel })} />
          </Row>
        </>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate({ checkCommand: command.trim() || null });
        }}
      >
        <label htmlFor="check-command" className="font-medium text-ink">
          Check command
        </label>
        <p className="text-xs text-ink-3">Runs in the task's folder after every run. Costs no AI usage.</p>
        <div className="mt-2 flex gap-2">
          <input
            id="check-command"
            value={command}
            placeholder="npm.cmd run check"
            spellCheck={false}
            onChange={(e) => setCommand(e.target.value)}
            className="h-10 flex-1 rounded-md border border-line bg-raised px-3 font-mono text-sm text-ink placeholder:text-ink-3"
          />
          <Button type="submit" disabled={!dirty || save.isPending}>
            {save.isPending && dirty ? "Saving" : "Save"}
          </Button>
        </div>
      </form>
      {save.error && <InlineError>{errorText(save.error)}</InlineError>}
      <UsageSettingsSection />
      <NotifySettingsSection />
      <PowerSettingsSection />
      <p className="text-xs text-ink-3">Seats and their roles are set on the welcome page.</p>
    </div>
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
    </div>
  );
}
