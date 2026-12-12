// Route: "Sync now" for GitHub Issues (A12). The sync also runs by itself every few minutes.
import { Hono } from "hono";
import { z } from "zod";
import type { TableInfo } from "../../shared/types.js";
import type { Database } from "better-sqlite3";
import { getTable } from "../db/tables.js";
import type { IssueSync } from "../git/issues.js";

const id = z.coerce.number().int().positive();

export function issuesApi({ db, issues }: { db: Database; issues: IssueSync | null }): Hono {
  const api = new Hono();
  api.post("/tables/:id/issues/sync", async (c) => {
    const tableId = id.safeParse(c.req.param("id"));
    const table = tableId.success ? getTable(db, tableId.data) : null;
    if (!table) return c.json({ error: "No such table" }, 404);
    if (!issues) return c.json({ error: "Issues sync isn't running" }, 404);
    if (!table.githubRepo) return c.json({ error: "This table has no GitHub remote" }, 409);
    if (!table.issuesSync) return c.json({ error: "Issues sync is off for this table" }, 409);
    await issues.sync(table.id);
    return c.json<TableInfo>(getTable(db, table.id) as TableInfo);
  });
  return api;
}
