import type { TableInfo } from "../../../shared/types.ts";

/** What the page says while something with GitHub doesn't work. */
export function githubLines(table: Pick<TableInfo, "githubError" | "issuesSync" | "issuesError">): string[] {
  const unseen = table.githubError ? `Roundtable can't read your pull requests on GitHub, so it doesn't see when one is merged. ${table.githubError}` : null;
  const issues = table.issuesSync && table.issuesError ? `GitHub Issues sync didn't work: ${table.issuesError}.${unseen ? "" : " Tasks carry on as usual."}` : null;
  return [unseen, issues].filter((l) => l !== null);
}
