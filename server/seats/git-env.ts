// What a seat's own git may do (A12, A14 rule 3). Every command a seat starts
// gets these settings through the environment, so they hold however the command
// is written: `git push` has nowhere to go, and `git stash` (one list, shared
// with your own folder and every other task) doesn't run. Fetch, commit, diff
// and merge work as always, and so does Roundtable's own push, which doesn't
// get this environment.
//
// The settings travel in GIT_CONFIG_PARAMETERS, the variable git itself uses to
// hand `-c` settings to its child programs. GIT_CONFIG_KEY_<n> would do the same,
// but Codex can drop variables with KEY in their name, and then every git command fails.
import { configParameters, git, trustOwnCopy } from "../git/repo.js";

/** Not a scheme git knows, so a push stops at once with this name in the message. */
const NOWHERE = "url.roundtable-seats-dont-push://";
/** Remotes on the network. Pushes to a plain folder still work, since a project's tests may need them. */
const NETWORK = ["https://", "http://", "ssh://", "git://", "git+ssh://", "ssh+git://", "git@"];
/** `git stash` reads this yes/no setting first and stops on anything else, showing the text. */
const NO_STASH = "stash.showPatch=seats commit on their branch instead of using the shared stash";

/** Room for the rules on top of the ones every push needs, in characters. */
const MAX_LENGTH = 10_000;

/** The other ways to write the same address, without the .git at the end. */
function spellings(url: string): string[] {
  const m = /^(?:[a-z+]+:\/\/)?(?:[^@/\s]+@)?([\w.-]+\.[a-z]{2,})(?::\d+)?[:/](.+?)(?:\.git)?\/?$/i.exec(url);
  if (!m?.[1] || !m[2] || /^[a-z]:[\\/]/i.test(url)) return [];
  return [`https://${m[1]}/${m[2]}`, `git@${m[1]}:${m[2]}`, `ssh://git@${m[1]}/${m[2]}`];
}

/** The settings for a project with these remote addresses (`push` = set as a push address of its own). */
export function seatGitSettings(remotes: { url: string; push: boolean }[]): string[] {
  const noPush = (address: string) => `${NOWHERE}.pushInsteadOf=${address}`;
  const known = remotes.filter((r) => r.url);
  const onNetwork = (url: string) => NETWORK.some((prefix) => url.startsWith(prefix));
  const settings = new Set<string>([
    NO_STASH,
    ...NETWORK.map(noPush),
    // git skips pushInsteadOf for an address set with pushurl.
    ...known.filter((r) => r.push).map((r) => `${NOWHERE}.insteadOf=${r.url}`),
    ...known.filter((r) => !onNetwork(r.url)).map((r) => noPush(r.url)),
  ]);
  // git picks the longest match, so the whole address wins over a rule in your own git settings.
  // With very many remotes the last ones go without: Windows starts nothing with too long an environment.
  let length = [...settings].reduce((n, s) => n + s.length, 0);
  for (const address of [...known.map((r) => r.url), ...known.flatMap((r) => spellings(r.url))]) {
    if ((length += noPush(address).length) > MAX_LENGTH) break;
    settings.add(noPush(address));
  }
  return [...settings];
}

/** With no name in your git settings, a seat's own commits get this one. Otherwise it would set one itself, for your folder too. */
async function nameForCommits(worktree: string, env: NodeJS.ProcessEnv): Promise<NodeJS.ProcessEnv> {
  const isSet = async (name: string) => (await git(["config", "--get", name], { cwd: worktree })).stdout.trim() !== "";
  const out: NodeJS.ProcessEnv = {};
  for (const [what, value] of [["NAME", "Roundtable"], ["EMAIL", "roundtable@localhost"]] as const) {
    if (await isSet(`user.${what.toLowerCase()}`)) continue;
    for (const who of ["AUTHOR", "COMMITTER"]) if (!env[`GIT_${who}_${what}`]) out[`GIT_${who}_${what}`] = value;
  }
  return out;
}

/** The variables for a seat working in `worktree`. Never throws. */
export async function seatGitEnv(worktree: string, env: NodeJS.ProcessEnv = process.env): Promise<NodeJS.ProcessEnv> {
  let remotes: { url: string; push: boolean }[] = [];
  try {
    const r = await git(["config", "-z", "--get-regexp", "^remote\\..*\\.(url|pushurl)$"], { cwd: worktree });
    remotes = r.stdout
      .split("\0")
      .filter(Boolean)
      .map((line) => ({ url: line.slice(line.indexOf("\n") + 1), push: /^[^\n]*\.pushurl\n/i.test(line) }));
  } catch {
    // The rules for every network address still hold.
  }
  return { ...configParameters([...seatGitSettings(remotes), ...trustOwnCopy(worktree)], env), ...(await nameForCommits(worktree, env)) };
}
