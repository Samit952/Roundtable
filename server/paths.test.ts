import path from "node:path";
import { describe, expect, it } from "vitest";
import { dataDir } from "./paths.js";

describe("dataDir", () => {
  it("uses %LOCALAPPDATA%\\Roundtable", () => {
    expect(dataDir({ LOCALAPPDATA: path.resolve("/Users/x/AppData/Local") })).toBe(
      path.join(path.resolve("/Users/x/AppData/Local"), "Roundtable"),
    );
  });

  it("can be overridden", () => {
    expect(dataDir({ ROUNDTABLE_DATA_DIR: path.resolve("/tmp/rt test"), LOCALAPPDATA: "C:/ignored" })).toBe(
      path.resolve("/tmp/rt test"),
    );
  });
});
