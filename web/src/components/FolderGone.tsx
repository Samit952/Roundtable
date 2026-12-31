// Shown above the table when the project's folder isn't where it was: "Where is it now?".
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { FolderX } from "lucide-react";
import type { TableInfo } from "../../../shared/types.ts";
import { api } from "../api.ts";
import { errorText } from "../lib/meta.ts";
import { keys } from "../useTableEvents.ts";
import { Button, InlineError } from "./ui.tsx";

export function FolderGone({ table }: { table: TableInfo | undefined }) {
  const qc = useQueryClient();
  const [folder, setFolder] = useState("");
  const save = useMutation({
    mutationFn: (path: string) => api.moveFolder(table?.id ?? 0, path),
    onSuccess: (saved) => {
      qc.setQueryData(keys.table(saved.id), saved);
      void qc.invalidateQueries({ queryKey: keys.tables });
    },
  });
  const pick = useMutation({ mutationFn: api.pickFolder, onSuccess: (p) => p && setFolder(p) });
  if (!table?.folderGone) return null;
  const error = save.error ?? pick.error;
  return (
    <form
      className="shrink-0 border-b border-[color-mix(in_oklab,var(--attention)_40%,transparent)] bg-attention-soft px-4 py-3 text-sm"
      onSubmit={(e) => {
        e.preventDefault();
        if (folder.trim()) save.mutate(folder.trim());
      }}
    >
      <label htmlFor="new-folder" className="flex items-center gap-2 font-medium text-ink">
        <FolderX size={15} className="shrink-0 text-attention" aria-hidden="true" />
        The project's folder isn't there anymore. Where is it now?
      </label>
      <p className="mt-0.5 text-xs text-ink-2">
        It was at <span className="font-mono break-all">{table.path}</span>. The tasks, notes and branches come along. You can also put the folder back.
      </p>
      <div className="mt-2 flex max-w-2xl flex-wrap gap-2">
        <input
          id="new-folder"
          value={folder}
          placeholder="C:\Users\you\code\project"
          spellCheck={false}
          autoComplete="off"
          onChange={(e) => setFolder(e.target.value)}
          className="h-10 min-w-0 flex-1 rounded-md border border-line bg-raised px-3 font-mono text-sm text-ink placeholder:text-ink-3"
        />
        <Button onClick={() => pick.mutate()} disabled={pick.isPending || save.isPending}>
          {pick.isPending ? "Waiting for you" : "Browse"}
        </Button>
        <Button type="submit" variant="primary" disabled={!folder.trim() || save.isPending}>
          {save.isPending ? "Moving" : "Use this folder"}
        </Button>
      </div>
      {error && <InlineError>{errorText(error)}</InlineError>}
    </form>
  );
}
