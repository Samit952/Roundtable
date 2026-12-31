// Runs before every test file. Windows deletes no folder while a program has something in
// it open, and one that a test just ended, or a virus scanner, lets go a moment later. So
// a test's own temp folder gets a few more tries there. What stays open still fails the test.
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";

const TRIES = 10;

if (process.platform === "win32") {
  const rmSync = fs.rmSync;
  fs.rmSync = (target, options) => {
    for (let n = 1; ; n++) {
      try {
        return rmSync(target, options);
      } catch (err) {
        if (n >= TRIES || path.dirname(String(target)).toLowerCase() !== tmpdir().toLowerCase()) throw err;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100 * n);
      }
    }
  };
  syncBuiltinESMExports();
}
