import { describe, expect, it } from "vitest";
import type { CheckStatus } from "../../../shared/types.ts";
import { startingChair } from "./seats.ts";

describe("startingChair", () => {
  const on = () => true;
  const pick = (claude: CheckStatus, codex: CheckStatus, chosen = false) => startingChair("claude", chosen, (id) => (id === "claude" ? claude : codex), on);
  it("goes with an AI that is installed and signed in", () => {
    expect(pick("ok", "ok")).toBe("claude");
    expect(pick("unknown", "ok")).toBe("claude");
    expect(pick("missing", "signed-out")).toBe("codex");
    expect(pick("signed-out", "ok")).toBe("codex");
    expect(pick("signed-out", "missing")).toBe("claude");
    expect(startingChair("claude", false, () => "ok", (id) => id === "codex")).toBe("codex");
  });
  it("keeps the one you picked yourself, unless it can't be the Chair", () => {
    expect(pick("signed-out", "ok", true)).toBe("claude");
    expect(pick("missing", "ok", true)).toBe("codex");
  });
});
