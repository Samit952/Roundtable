import { describe, expect, it } from "vitest";
import { notInThread } from "./ChatBar.tsx";

describe("a message on its way to the Chair", () => {
  it("shows until the thread has it", () => {
    expect(notInThread(" Add a map\n", [])).toBe("Add a map");
    expect(notInThread("Add a map", [{ role: "user", text: "Add a shop" }, { role: "chair", text: "Add a map" }])).toBe("Add a map");
    expect(notInThread("Add a map", [{ role: "user", text: "Add a map" }, { role: "chair", text: "One task." }])).toBeNull();
  });
});
