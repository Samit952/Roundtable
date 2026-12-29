import { describe, expect, it } from "vitest";
import type { CheckItem, CheckStatus, SeatId } from "../../shared/types.js";
import { SetupWatch } from "./setup.js";

const item = (id: SeatId, status: CheckStatus): CheckItem => ({ id, label: id, optional: false, status, detail: "", ...(status === "ok" ? {} : { fix: `fix ${id}` }) });

describe("SetupWatch", () => {
  it("knows nothing until the first look, then keeps the answer and tells what changed", async () => {
    let claude: CheckStatus = "signed-out";
    const looked: SeatId[] = [];
    const w = new SetupWatch((s) => (looked.push(s), Promise.resolve(item(s, s === "claude" ? claude : "ok"))));
    let changes = 0;
    w.onChange(() => changes++);
    expect(w.read().claude).toEqual({ status: "unknown" });
    expect(looked).toEqual([]);
    await w.look();
    expect(w.read()).toEqual({ claude: { status: "signed-out", fix: "fix claude" }, agy: { status: "ok" }, codex: { status: "ok" } });
    const before = changes;
    await w.look(["claude"]);
    expect(changes).toBe(before);
    claude = "ok";
    await w.look(["claude"]);
    expect(w.read().claude).toEqual({ status: "ok" });
    expect(changes).toBe(before + 1);
  });

  it("looks a problem up again after two minutes, a good answer after fifteen", async () => {
    const looked: SeatId[] = [];
    const w = new SetupWatch((s) => (looked.push(s), Promise.resolve(item(s, s === "agy" ? "missing" : "ok"))));
    w.note([item("claude", "ok"), item("agy", "missing"), item("codex", "ok")]);
    const at = Date.now();
    w.read(at + 60_000);
    expect(looked).toEqual([]);
    w.read(at + 3 * 60_000);
    expect(looked).toEqual(["agy"]);
    await w.look(["agy"]);
    w.read(at + 16 * 60_000);
    expect(looked.slice(1).sort()).toEqual(["agy", "claude", "codex"]);
  });

  it("takes the setup list's rows, and keeps what it knew when a look breaks", async () => {
    const w = new SetupWatch(() => Promise.reject(new Error("boom")));
    w.note([item("codex", "missing"), { ...item("claude", "ok"), id: "git" }]);
    await w.look(["codex"]);
    expect(w.read().codex.status).toBe("missing");
  });
});
