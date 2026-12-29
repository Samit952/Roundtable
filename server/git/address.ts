// A project can move to GitHub, or to another address there, after it was connected.
import type { Database } from "better-sqlite3";
import type { TableInfo } from "../../shared/types.js";
import { setGithubRepo } from "../db/tables.js";
import { currentGithubRepo } from "./repo.js";

/**
 * Reads the project's GitHub address again (from its own git settings, no network) and
 * saves it when it changed. An address that is gone or not on GitHub leaves the saved one.
 */
export async function refreshGithubRepo(db: Database, table: Pick<TableInfo, "id" | "path" | "githubRepo">): Promise<boolean> {
  const now = await currentGithubRepo(table.path).catch(() => null);
  return now !== null && now !== table.githubRepo && setGithubRepo(db, table.id, now);
}
