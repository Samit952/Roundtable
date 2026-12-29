import { describe, expect, it } from "vitest";
import { tableLabel } from "./tableNames.ts";

const table = (id: number, path: string) => ({ id, path, name: path.split(/[\\/]/).at(-1) ?? "" });

describe("tableLabel", () => {
  it("adds the folder above only to names that repeat", () => {
    const tables = [table(1, "C:\\Code\\shop\\web"), table(2, "C:\\Code\\blog\\web"), table(3, "C:\\Code\\api")];
    expect(tables.map((t) => tableLabel(t, tables))).toEqual(["shop/web", "blog/web", "api"]);
  });

  it("goes further up when those are the same too", () => {
    const tables = [table(1, "/home/me/one/app/web"), table(2, "/home/me/two/app/web")];
    expect(tables.map((t) => tableLabel(t, tables))).toEqual(["one/app/web", "two/app/web"]);
  });
});
