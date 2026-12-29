// "No tests were run": said about finished work at a table without a check command,
// with the project's own test script to turn on.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { CheckInfo, TableInfo } from "../../../shared/types.ts";
import { api } from "../api.ts";
import { errorText } from "../lib/meta.ts";
import { keys } from "../useTableEvents.ts";
import { Button, InlineError } from "./ui.tsx";

/** What a passed check says about tests. Null = they ran. */
export function noTestsText(check: Pick<CheckInfo, "command"> | undefined, table: Pick<TableInfo, "checkCommand">): string | null {
  if (!check || check.command) return null;
  return table.checkCommand ? "No tests were run on this work: it was checked before the check command was set." : "No tests were run: this table has no check command. You can set one in Table settings.";
}

/** The project's own test script, for a table with no check command. */
export function useSuggestedCheck(table: TableInfo) {
  return useQuery({ queryKey: keys.suggestedCheck(table.id), queryFn: () => api.suggestedCheck(table.id), enabled: !table.checkCommand, staleTime: 60_000 });
}

export function NoTests({ check, table }: { check: Pick<CheckInfo, "command"> | undefined; table: TableInfo }) {
  const qc = useQueryClient();
  const text = noTestsText(check, table);
  const { data: command } = useSuggestedCheck(table);
  const save = useMutation({
    mutationFn: (checkCommand: string) => api.updateTable(table.id, { checkCommand }),
    onSuccess: (saved) => {
      qc.setQueryData(keys.table(table.id), saved);
      void qc.invalidateQueries({ queryKey: keys.tables });
    },
  });
  if (!text) return null;
  return (
    <div className="mt-2 text-sm text-attention">
      <p>{text}</p>
      {command && !table.checkCommand && (
        <Button size="sm" className="mt-2" disabled={save.isPending} onClick={() => save.mutate(command)}>
          Run {command} after every task
        </Button>
      )}
      {save.error && <InlineError>{errorText(save.error)}</InlineError>}
    </div>
  );
}
