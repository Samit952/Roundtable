// What Roundtable does when git gives no answer: a slow disk, a virus scanner, a very big project.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RunResult } from "../system/which.js";
import { fileOwners } from "../runs/context.js";
import { getTable } from "../db/tables.js";
import { git, world } from "../world.kit.js";
import { mergeBaseIntoBranch } from "./github.js";
import { nestedRepos } from "./nested.js";
import { remoteAddress } from "./repo.js";

const broken = vi.hoisted(() => ({ when: null as RegExp | null, times: 0 }));
vi.mock("../system/which.js", async (original) => {
  const real = await original<typeof import("../system/which.js")>();
  const runProgram = (bin: string, args: string[], opts?: Parameters<typeof real.runProgram>[2]): Promise<RunResult> =>
    broken.when?.test(args.join(" ")) && broken.times-- > 0 ? Promise.resolve({ code: null, stdout: "", stderr: "", timedOut: true }) : real.runProgram(bin, args, opts);
  return { ...real, runProgram };
});
vi.setConfig({ testTimeout: 60_000 });

let w: ReturnType<typeof world> | null = null;
afterEach(() => ((broken.when = null), w?.close(), (w = null)));
const slow = (when: RegExp, times = 1) => Object.assign(broken, { when, times });

describe("when git can't say which remote the project has", () => {
  it("nothing starts from your own branch", async () => {
    w = world();
    git(w.repo, "commit", "-q", "--allow-empty", "-m", "not pushed yet");
    const t = w.task("Footer");
    slow(/^remote get-url/, 99);
    expect((await w.run(t.id, `put("a.js", "1");`)).state).toBe("failed");
    expect(w.log(t.id)).toContain("Git couldn't say which remote this project has, so nothing was started. It said: timed out");
  });

  it("the work waits in Needs you, and Approve sends it", async () => {
    w = world();
    const t = w.task("Footer");
    w.answers[0] = { pass: true, problems: [], feedback_for_seat: "" };
    // Only once the Chair has been asked: from there on the work is published.
    const done = w.run(t.id, `put("a.js", "1");`);
    while (w.asked.length === 0) await new Promise((r) => setTimeout(r, 1));
    slow(/^remote$/, 99);
    expect((await done).state).toBe("needs_you");
    expect(w.log(t.id)).toContain("git couldn't say which remote the project has (timed out)");
    broken.when = null;
    await w.checks.approve(t.id);
    expect(await w.settle(t.id)).toMatchObject({ state: "review", result: "pr" });
  });

  it("a merge of the base branch is tried again later", async () => {
    w = world();
    const t = w.task("Footer");
    await w.run(t.id, `put("a.js", "1");`);
    slow(/^remote get-url/);
    expect(await mergeBaseIntoBranch(w.folder(t.id), "main")).toMatchObject({ outcome: "failed", offline: true });
    slow(/^remote$/);
    expect(await remoteAddress(w.repo)).toEqual({ url: null, several: false, problem: "timed out" });
  });
});

describe("when git can't say what is in a task's folder", () => {
  it("its files count as taken", async () => {
    w = world();
    const one = w.task("One");
    await w.run(one.id, `put("shared.txt", "1");`);
    const two = w.task("Two");
    const table = getTable(w.db, w.tableId);
    if (!table) throw new Error("no table");
    const owners = async (file: string) => (w ? (await fileOwners(w.db, table, two.id, [file])).get(file) : null);
    expect([await owners("shared.txt"), await owners("other.txt")]).toEqual([[one.id], []]);
    slow(/no-optional-locks status/);
    expect(await owners("other.txt")).toEqual([]);
    slow(/no-optional-locks status/, 99);
    expect(await owners("other.txt")).toEqual([one.id]);
  });

  it("nobody says that it holds nothing of its own", async () => {
    w = world();
    expect(await nestedRepos(w.repo)).toEqual([]);
    slow(/^ls-files --others/);
    expect(await nestedRepos(w.repo)).toBeNull();
  });
});
