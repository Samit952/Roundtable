// Routes: tables (connect, init, clone, update) and the setup checks.
import path from "node:path";
import type { Database } from "better-sqlite3";
import { Hono } from "hono";
import { z } from "zod";
import {
  CHAIR_SEATS,
  CHECKERS,
  CHECK_IDS,
  LIMIT_RULES,
  SEAT_IDS,
  type CheckId,
  type CheckItem,
  type ChecksResponse,
  type ConnectResponse,
  type PickFolderResponse,
  type SuggestedCheckResponse,
  type TableInfo,
  type TablesResponse,
} from "../../shared/types.js";
import { EFFORT_LEVELS, ROUTING_MODES, isModelName } from "../../shared/models.js";
import { createTable, getTable, listTables, moveTaskBases, projectName, tableAt, updateTable } from "../db/tables.js";
import { GitError, baseBranchProblem, branchGone, cloneRepo, inspectFolder, rtTaken } from "../git/repo.js";
import { makeRepo, needsFirstCommit } from "../git/first-commit.js";
import { findMoved, moveTo, withFolder } from "../git/moved.js";
import type { EventBus } from "../events.js";
import { suggestCheckCommand } from "../chair/suggest-check.js";
import { checkCommandProblem } from "../../shared/check-command.js";

export type ApiDeps = {
  detectAll: () => Promise<CheckItem[]>;
  detectOne: (id: CheckId) => Promise<CheckItem>;
  pickFolder: () => Promise<string | null>;
  /** Demo mode only has its made-up project: its fake seats write made-up commits. */
  demo?: boolean;
};

const DEMO_ONLY = "Demo mode has one made-up project and leaves yours alone. Start Roundtable without --demo to connect your own.";

const folderPath = z
  .string()
  .trim()
  .min(1, "Enter a folder path")
  .max(1000)
  // Pasted paths often come wrapped in quotes ("Copy as path" in Explorer).
  .transform((p) => p.replace(/^"(.*)"$/, "$1"))
  .refine((p) => path.isAbsolute(p), "Use a full path, like C:\\Users\\you\\code\\project");

/** A model name as the CLIs take it (letters, digits, . _ - [ ]): never anything a shell would read. */
const modelName = z.string().trim().refine(isModelName, "That isn't a model name the CLI would take");

const connectBody = z.object({ path: folderPath });
const cloneBody = z.object({ url: z.string().trim().min(1, "Paste a GitHub repo link").max(300), parentDir: folderPath });
const updateBody = z.object({
  baseBranch: z.string().trim().min(1, "Enter a branch name").max(200).optional(),
  chairSeat: z.enum(CHAIR_SEATS).optional(),
  planModel: modelName.optional(),
  checkModel: modelName.optional(),
  planEffort: z.enum(EFFORT_LEVELS).nullable().optional(),
  checkEffort: z.enum(EFFORT_LEVELS).nullable().optional(),
  routingMode: z.enum(ROUTING_MODES).optional(),
  checkCommand: z.string().trim().max(300, "Keep the check command under 300 characters").refine((c) => !/[\r\n\0]/.test(c), "The check command must be one line")
    .superRefine((c, ctx) => {
      const problem = checkCommandProblem(c, process.platform === "win32");
      if (problem) ctx.addIssue({ code: "custom", message: problem });
    })
    .nullable().optional(),
  installFirst: z.boolean().optional(),
  claudeProject: z.boolean().optional(),
  checker: z.enum(CHECKERS).optional(),
  maxRounds: z.number().int().min(1, "At least 1 round").max(10, "At most 10 rounds").optional(),
  autoMerge: z.boolean().optional(),
  limitFallback: z.enum(LIMIT_RULES).optional(),
  issuesSync: z.boolean().optional(),
  seats: z
    .array(
      z.object({
        seat: z.enum(SEAT_IDS),
        role: z.string().trim().max(200, "Keep a role under 200 characters"),
        enabled: z.boolean(),
        model: z.union([z.literal("auto"), z.literal("default"), modelName]).optional(),
        effort: z.enum(["auto", "default", ...EFFORT_LEVELS]).optional(),
      }),
    )
    .max(SEAT_IDS.length)
    .optional(),
});

function firstIssue(err: z.ZodError): string {
  return err.issues[0]?.message ?? "Invalid request";
}

async function connect(db: Database, folder: string): Promise<ConnectResponse> {
  const found = await inspectFolder(folder);
  if (found.kind === "not-repo") return { needsInit: true, path: found.path };
  if (await needsFirstCommit(found.info.root)) return { needsInit: true, path: found.info.root, isRepo: true };
  const moved = await findMoved(db, found.info);
  if (moved) return { table: moved };
  const taken = tableAt(db, found.info.root) ? null : await rtTaken(found.info.root, found.info.baseFromRemote);
  if (taken) throw new GitError(`${taken}. Then connect the project again.`);
  const { table } = createTable(db, found.info, projectName(found.info.root, found.info.githubRepo));
  return { table };
}

export function tablesApi(db: Database, deps: ApiDeps, bus?: EventBus): Hono {
  const api = new Hono();

  api.get("/tables", (c) => c.json<TablesResponse>({ tables: listTables(db).map(withFolder) }));

  api.get("/tables/:id", (c) => {
    const table = getTable(db, Number(c.req.param("id")));
    return table ? c.json(withFolder(table)) : c.json({ error: "No such table" }, 404);
  });

  for (const route of ["/tables", "/tables/init", "/tables/clone", "/tables/:id/folder"]) {
    api.post(route, async (c, next) => (deps.demo ? c.json({ error: DEMO_ONLY }, 403) : next()));
  }

  // Connect a folder. Not a git repo -> { needsInit } so the page can offer "Make this a git repo".
  api.post("/tables", async (c) => {
    const body = connectBody.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: firstIssue(body.error) }, 400);
    return c.json<ConnectResponse>(await connect(db, body.data.path));
  });

  // "Make this a git repo": git init and a first commit, only after the user clicked.
  api.post("/tables/init", async (c) => {
    const body = connectBody.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: firstIssue(body.error) }, 400);
    const leftOut = await makeRepo(body.data.path);
    return c.json<ConnectResponse>({ ...(await connect(db, body.data.path)), ...(leftOut.length > 0 ? { leftOut } : {}) });
  });

  api.post("/tables/clone", async (c) => {
    const body = cloneBody.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: firstIssue(body.error) }, 400);
    const folder = await cloneRepo(body.data.url, body.data.parentDir);
    return c.json<ConnectResponse>(await connect(db, folder));
  });

  // The project's folder was moved or renamed: "Where is it now?".
  api.post("/tables/:id/folder", async (c) => {
    const table = getTable(db, Number(c.req.param("id")));
    if (!table) return c.json({ error: "No such table" }, 404);
    const body = connectBody.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: firstIssue(body.error) }, 400);
    const moved = await moveTo(db, table, body.data.path);
    bus?.publish({ type: "table", tableId: moved.id });
    return c.json<TableInfo>(moved);
  });

  // A check command to offer when none is set (the project's own test script).
  api.get("/tables/:id/suggested-check", async (c) => {
    const table = getTable(db, Number(c.req.param("id")));
    if (!table) return c.json({ error: "No such table" }, 404);
    return c.json<SuggestedCheckResponse>({ command: await suggestCheckCommand(table.path).catch(() => null) });
  });

  api.patch("/tables/:id", async (c) => {
    const id = Number(c.req.param("id"));
    const body = updateBody.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: firstIssue(body.error) }, 400);
    const current = getTable(db, id);
    if (!current) return c.json({ error: "No such table" }, 404);
    const chair = body.data.chairSeat ?? current.chairSeat;
    // The patch may list only some seats; the rest keep their current setting.
    const seatsAfter = current.seats.map((s) => ({ ...s, ...body.data.seats?.find((p) => p.seat === s.seat) }));
    const chairEnabled = seatsAfter.find((s) => s.seat === chair)?.enabled ?? false;
    if (!chairEnabled) return c.json({ error: "The Chair's seat has to be turned on" }, 400);
    if (body.data.baseBranch !== undefined && body.data.baseBranch !== current.baseBranch) {
      const problem = await baseBranchProblem(current.path, body.data.baseBranch);
      if (problem) return c.json({ error: problem }, 400);
      // Tasks that already started keep their base, unless GitHub doesn't have it anymore.
      if (await branchGone(current.path, current.baseBranch)) moveTaskBases(db, id, current.baseBranch, body.data.baseBranch);
    }
    const table = updateTable(db, id, body.data);
    bus?.publish({ type: "table", tableId: id });
    return c.json(table && withFolder(table));
  });

  // The checklist is about this computer, not one table, so it works before any table exists.
  api.get("/checks", async (c) => c.json<ChecksResponse>({ checks: await deps.detectAll() }));
  api.get("/checks/:id", async (c) => {
    const id = c.req.param("id");
    if (!(CHECK_IDS as readonly string[]).includes(id)) return c.json({ error: "No such check" }, 404);
    return c.json(await deps.detectOne(id as CheckId));
  });
  // A15 route name; same checks.
  api.post("/tables/:id/detect", async (c) => {
    if (!getTable(db, Number(c.req.param("id")))) return c.json({ error: "No such table" }, 404);
    return c.json<ChecksResponse>({ checks: await deps.detectAll() });
  });

  api.post("/system/pick-folder", async (c) => {
    try {
      return c.json<PickFolderResponse>({ path: await deps.pickFolder() });
    } catch (err) {
      return c.json({ error: (err as Error).message }, 400);
    }
  });

  return api;
}
