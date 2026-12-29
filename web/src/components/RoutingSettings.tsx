// Models, effort and routing in table settings (A8 "routing"): which model and
// effort the Chair and each seat use, how the router trades usage for quality,
// and what it has learned so far. Built from the existing settings rows and selects.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { ChevronDown, Download } from "lucide-react";
import {
  EFFORT_NAMES,
  KIND_NAMES,
  QUALITY_FLOOR,
  ROUTING_MODES,
  ROUTING_MODE_NAMES,
  SEAT_MODELS,
  effortSent,
  isEffort,
  modelLabel,
  seatEfforts,
  type Effort,
  type RoutingMode,
} from "../../../shared/models.ts";
import {
  SEAT_INFO,
  type SeatConfig,
  type SeatId,
  type TableInfo,
  type UpdateTableRequest,
} from "../../../shared/types.ts";
import { api } from "../api.ts";
import { cx, errorText } from "../lib/meta.ts";
import { keys } from "../useTableEvents.ts";
import { InlineError, LinkButton } from "./ui.tsx";

const MODE_HINTS: Record<RoutingMode, string> = {
  save: `Lightest models that pass about ${Math.round(QUALITY_FLOOR.save * 100)}% of the time; more rounds, less usage`,
  balanced: `The least usage that still passes about ${Math.round(QUALITY_FLOOR.balanced * 100)}% of the time`,
  quality: `Stronger models: aims for about ${Math.round(QUALITY_FLOOR.quality * 100)}% first-time passes`,
};

function Select({
  label,
  value,
  onChange,
  disabled,
  children,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <span className="relative inline-block min-w-0 flex-1">
      <select
        aria-label={label}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        className="h-9 w-full appearance-none rounded border border-line bg-raised pr-7 pl-2 text-sm text-ink-2 disabled:opacity-50"
      >
        {children}
      </select>
      <ChevronDown
        size={14}
        className="pointer-events-none absolute top-2.5 right-2 text-ink-3"
        aria-hidden="true"
      />
    </span>
  );
}

/** Options for one seat's model: its catalog, plus a typed-in name if one is saved. */
function modelOptions(
  seat: SeatId,
  value: string,
  extra: readonly (readonly [string, string])[],
) {
  const models = SEAT_MODELS[seat].models;
  const known =
    extra.some(([v]) => v === value) || models.some((m) => m.id === value);
  return (
    <>
      {extra.map(([v, l]) => (
        <option key={v} value={v}>
          {l}
        </option>
      ))}
      {!known && <option value={value}>{value}</option>}
      {models.map((m) => (
        <option key={m.id} value={m.id} title={m.note}>
          {m.label}
        </option>
      ))}
    </>
  );
}

function effortOptions(
  seat: SeatId,
  model: string,
  extra: readonly (readonly [string, string])[],
) {
  return (
    <>
      {extra.map(([v, l]) => (
        <option key={v} value={v}>
          {l}
        </option>
      ))}
      {seatEfforts(seat, model).map((e) => (
        <option key={e} value={e}>
          {EFFORT_NAMES[e]}
        </option>
      ))}
    </>
  );
}

function Line({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="grid items-center gap-2 sm:grid-cols-[1fr_auto]">
      <div>
        <p className="font-medium text-ink">{label}</p>
        {hint && <p className="text-xs text-ink-3">{hint}</p>}
      </div>
      <div className="flex gap-2 sm:w-80">{children}</div>
    </div>
  );
}

export function RoutingSettingsSection({
  table,
  seg,
}: {
  table: TableInfo;
  seg: (active: boolean) => string;
}) {
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: (patch: UpdateTableRequest) => api.updateTable(table.id, patch),
    onSuccess: (saved) => {
      qc.setQueryData(keys.table(table.id), saved);
      void qc.invalidateQueries({ queryKey: keys.tables });
    },
  });
  const chair = table.chairSeat;
  const canChair = chair === "claude" || chair === "codex";
  const seatPatch = (
    s: SeatConfig,
    change: Partial<Pick<SeatConfig, "model" | "effort">>,
  ) =>
    save.mutate({
      seats: [{ seat: s.seat, role: s.role, enabled: s.enabled, ...change }],
    });
  // A level saved before that the CLI doesn't take shows as the one it gets.
  const effortValue = (seat: SeatId, model: string, e: string | null) =>
    isEffort(e) ? (effortSent(seat, model, e) ?? "default") : (e ?? "default");
  const toEffort = (v: string) => (v === "default" ? null : (v as Effort));

  return (
    <section
      className="space-y-4 border-t border-line pt-4"
      aria-labelledby="routing-heading"
    >
      <div>
        <h3 id="routing-heading" className="font-medium text-ink">
          Models and usage
        </h3>
        <p className="text-xs text-ink-3">
          Roundtable picks the seat, model and effort for each task in code,
          from the task's kind and difficulty, each seat's usage and how past
          runs went. The Chair only suggests.
        </p>
      </div>

      <Line label="Pick for" hint={MODE_HINTS[table.routingMode]}>
        <div
          className="flex flex-1 rounded-md bg-sunken p-1"
          role="radiogroup"
          aria-label="Pick for"
        >
          {ROUTING_MODES.map((m) => (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={table.routingMode === m}
              className={seg(table.routingMode === m)}
              onClick={() =>
                table.routingMode !== m && save.mutate({ routingMode: m })
              }
            >
              {ROUTING_MODE_NAMES[m]}
            </button>
          ))}
        </div>
      </Line>

      {canChair && (
        <>
          <Line
            label="The Chair plans with"
            hint="A light model is enough to split the work"
          >
            <Select
              label="Planning model"
              value={table.planModel}
              onChange={(v) => save.mutate({ planModel: v })}
            >
              {modelOptions(chair, table.planModel, [])}
            </Select>
            <Select
              label="Planning effort"
              value={effortValue(chair, table.planModel, table.planEffort)}
              onChange={(v) => save.mutate({ planEffort: toEffort(v) })}
            >
              {effortOptions(chair, table.planModel, [["default", "Default effort"]])}
            </Select>
          </Line>
          <Line
            label="The Chair checks with"
            hint={
              table.checker === "me"
                ? "Not used while you check"
                : "Hard tasks get one step more effort when this is Default"
            }
          >
            <Select
              label="Checking model"
              value={table.checkModel}
              disabled={table.checker === "me"}
              onChange={(v) => save.mutate({ checkModel: v })}
            >
              {modelOptions(chair, table.checkModel, [])}
            </Select>
            <Select
              label="Checking effort"
              value={effortValue(chair, table.checkModel, table.checkEffort)}
              disabled={table.checker === "me"}
              onChange={(v) => save.mutate({ checkEffort: toEffort(v) })}
            >
              {effortOptions(chair, table.checkModel, [["default", "Default effort"]])}
            </Select>
          </Line>
        </>
      )}

      {table.seats
        .filter((s) => s.enabled)
        .map((s) => (
          <Line key={s.seat} label={SEAT_INFO[s.seat].name} hint={seatHint(s)}>
            <Select
              label={`${SEAT_INFO[s.seat].name} model`}
              value={s.model}
              onChange={(v) => seatPatch(s, { model: v })}
            >
              {modelOptions(s.seat, s.model, [
                ["auto", "Auto model"],
                ["default", "CLI default"],
              ])}
            </Select>
            <Select
              label={`${SEAT_INFO[s.seat].name} effort`}
              value={effortValue(s.seat, s.model, s.effort)}
              onChange={(v) => seatPatch(s, { effort: v })}
            >
              {effortOptions(s.seat, s.model, [
                ["auto", "Auto effort"],
                ["default", "CLI default"],
              ])}
            </Select>
          </Line>
        ))}
      {save.error && <InlineError>{errorText(save.error)}</InlineError>}
      <RoutingStatsTable />
    </section>
  );
}

function seatHint(s: SeatConfig): string {
  if (s.model === "auto" && s.effort === "auto") return "Picked per task";
  if (s.model === "default" && s.effort === "default")
    return "Always the CLI's own default";
  const m =
    s.model === "auto"
      ? "model picked per task"
      : s.model === "default"
        ? "the CLI's default model"
        : modelLabel(s.seat, s.model);
  const e =
    s.effort === "auto"
      ? "effort picked per task"
      : s.effort === "default"
        ? "default effort"
        : `${s.effort} effort`;
  return `${m}, ${e}`;
}

function pct(n: number, of: number): string {
  return of === 0 ? "-" : `${Math.round((n / of) * 100)}%`;
}

/** What the router has learned: pass rates per seat, model, effort and kind. */
function RoutingStatsTable() {
  const stats = useQuery({
    queryKey: keys.routingStats,
    queryFn: api.routingStats,
  });
  const rows = stats.data?.stats ?? [];
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-medium text-ink">What worked so far</p>
        <LinkButton
          size="sm"
          variant="ghost"
          href="/api/outcomes/export"
          download
        >
          <Download size={14} aria-hidden="true" /> Download routing data
        </LinkButton>
      </div>
      {stats.error ? (
        <InlineError>{errorText(stats.error)}</InlineError>
      ) : rows.length === 0 ? (
        <p className="text-xs text-ink-3">
          No checked runs yet. Each run the Chair or you check adds a row here,
          and the router uses it from the next task on.
        </p>
      ) : (
        <div className="max-h-56 overflow-auto rounded border border-line">
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 bg-sunken text-ink-3">
              <tr>
                <th className="px-2 py-1.5 font-medium">Seat and model</th>
                <th className="px-2 py-1.5 font-medium">Kind</th>
                <th className="px-2 py-1.5 text-right font-medium">Passed</th>
                <th className="px-2 py-1.5 text-right font-medium">Tokens</th>
              </tr>
            </thead>
            <tbody>
              {rows.slice(0, 40).map((r, i) => (
                <tr key={i} className="border-t border-line text-ink-2">
                  <td className="px-2 py-1.5">
                    {SEAT_INFO[r.seat].name}, {modelLabel(r.seat, r.model)}
                    {r.effort ? `, ${r.effort}` : ""}
                  </td>
                  <td className="px-2 py-1.5">
                    {r.kind ? KIND_NAMES[r.kind] : "-"}
                  </td>
                  <td
                    className={cx(
                      "px-2 py-1.5 text-right tabular-nums",
                      r.passed / r.runs < 0.5 && "text-danger",
                    )}
                  >
                    {r.passed} of {r.runs} ({pct(r.passed, r.runs)})
                  </td>
                  <td className="px-2 py-1.5 text-right tabular-nums">
                    {r.avgTokens === null ? "-" : r.avgTokens.toLocaleString()}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
