import type { TableInfo } from "../../../shared/types.ts";

/** Why some labeled issues didn't become tasks, for Settings. Null = none were skipped. */
export function skippedIssues(count: number): string | null {
  if (count <= 0) return null;
  return `${count === 1 ? "1 labeled issue was" : `${count} labeled issues were`} skipped: only issues written by people in the project become tasks. Add the task here yourself if you want it.`;
}

/** What the page says while something with GitHub doesn't work. */
export function githubLines(table: Pick<TableInfo, "githubError" | "issuesSync" | "issuesError">): string[] {
  const unseen = table.githubError ? `Roundtable can't read your pull requests on GitHub, so it doesn't see when one is merged. ${table.githubError}` : null;
  const issues = table.issuesSync && table.issuesError ? `GitHub Issues sync didn't work: ${table.issuesError}.${unseen ? "" : " Tasks carry on as usual."}` : null;
  return [unseen, issues].filter((l) => l !== null);
}
