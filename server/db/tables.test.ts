import path from "node:path";
import { describe, expect, it } from "vitest";
import { openDb } from "./index.js";
import { createTable, projectName } from "./tables.js";

describe("a project's name", () => {
  it("is its folder's, or for a whole drive its GitHub name or the drive", () => {
    expect(projectName("D:\\code\\My Site", "me/site", path.win32)).toBe("My Site");
    expect(projectName("D:\\", "me/site", path.win32)).toBe("site");
    expect(projectName("D:\\", null, path.win32)).toBe("D:\\");
  });

  it("is never empty, also for a table saved without one", () => {
    const db = openDb(":memory:");
    expect(createTable(db, { root: "/", githubRepo: "me/site", baseBranch: "main" }, "").table.name).toBe("site");
    db.close();
  });
});
