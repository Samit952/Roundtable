// Runs before a build or a start, so that an old Node.js gets a plain sentence instead of an
// error from inside a package. Plain JavaScript that an old Node.js can read too.
import { readFileSync } from "node:fs";

const wanted = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).engines.node.replace(">=", "");
const have = (process.argv[2] || process.version).replace(/^v/, "");
const [major, minor] = have.split(".").map(Number);
const [needMajor, needMinor] = wanted.split(".").map(Number);

if (major < needMajor || (major === needMajor && minor < needMinor)) {
  console.error(`\nRoundtable needs Node.js ${wanted} or newer, and this is ${have}.\nInstall the LTS version from https://nodejs.org, open a new terminal, then run npm.cmd install and npm.cmd start again.\n`);
  process.exitCode = 1;
}
