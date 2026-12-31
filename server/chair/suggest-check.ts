// A check command to offer for a project that has none set: its own "check" or "test"
// script, the way this computer runs it. Nothing is run or saved here.
import { readFileSync } from "node:fs";
import path from "node:path";
import { installsFor } from "./install.js";

/** What `npm init` writes for a project without tests. */
const NO_TESTS = /no test specified/i;

export async function suggestCheckCommand(folder: string, windows = process.platform === "win32"): Promise<string | null> {
  for (const { dir, tool } of await installsFor(folder)) {
    try {
      const { scripts = {} } = JSON.parse(readFileSync(path.join(folder, dir, "package.json"), "utf8")) as { scripts?: Record<string, unknown> };
      const has = (name: string) => typeof scripts[name] === "string" && !NO_TESTS.test(scripts[name]);
      const script = ["check", "test"].find(has);
      if (!script || /[\s"'%&|<>^;$`!]/.test(dir)) continue;
      const run = `${tool}${windows && tool !== "bun" ? ".cmd" : ""} ${tool === "npm" && script === "test" ? "" : "run "}${script}`;
      return dir ? `cd ${dir} && ${run}` : run;
    } catch {
      // no package.json that can be read here
    }
  }
  return null;
}
