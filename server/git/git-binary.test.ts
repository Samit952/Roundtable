import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { git } from "./repo.js";

afterEach(() => vi.unstubAllEnvs());

// On Windows every look on the PATH starts three programs and stops everything else meanwhile.
describe.skipIf(process.platform === "win32")("where git is", () => {
  it("is looked up once, and again when the PATH changes or git is gone from there", async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), "rt which "));
    try {
      const looks = path.join(root, "looks");
      const install = (name: string) => {
        const bin = path.join(root, name);
        mkdirSync(bin);
        writeFileSync(looks, "");
        writeFileSync(path.join(bin, "git"), `#!/bin/sh\necho ${name}\n`);
        writeFileSync(path.join(bin, "which"), `#!/bin/sh\necho look >> "${looks}"\n[ -f "${bin}/git" ] && echo "${bin}/git"\n`);
        for (const f of ["git", "which"]) chmodSync(path.join(bin, f), 0o755);
        return bin;
      };
      const count = () => readFileSync(looks, "utf8").split("\n").length - 1;
      const first = install("first");
      vi.stubEnv("PATH", `${first}:/usr/bin:/bin`);
      for (let i = 0; i < 3; i++) expect((await git(["version"])).stdout.trim()).toBe("first");
      expect(count()).toBe(1);

      const second = install("second");
      vi.stubEnv("PATH", `${second}:/usr/bin:/bin`);
      expect((await git(["version"])).stdout.trim()).toBe("second");
      rmSync(path.join(second, "git"));
      await expect(git(["version"])).rejects.toThrow(/Git isn't installed/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
