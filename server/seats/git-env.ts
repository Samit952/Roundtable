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
import { git } from "../git/repo.js";

/** Not a scheme git knows, so a push stops at once with this name in the message. */
const NOWHERE = "url.roundtable-seats-dont-push://";
/** Remotes on the network. Pushes to a plain folder still work, since a project's tests may need them. */
const NETWORK = ["https://", "http://", "ssh://", "git://", "git+ssh://", "ssh+git://", "git@"];
/** `git stash` reads this yes/no setting first and stops on anything else, showing the text. */
const NO_STASH = "stash.showPatch=seats commit on their branch instead of using the shared stash";

/** The other ways to write the same address, without the .git at the end. */
function spellings(url: string): string[] {
  const m = /^(?:[a-z+]+:\/\/)?(?:[^@/\s]+@)?([\w.-]+\.[a-z]{2,})(?::\d+)?[:/](.+?)(?:\.git)?\/?$/i.exec(url);
  if (!m?.[1] || !m[2] || /^[a-z]:[\\/]/i.test(url)) return [];
  return [`https://${m[1]}/${m[2]}`, `git@${m[1]}:${m[2]}`, `ssh://git@${m[1]}/${m[2]}`];
}

/** The settings for a project with these remote addresses (`push` = set as a push address of its own). */
export function seatGitSettings(remotes: { url: string; push: boolean }[]): string[] {
  const settings = new Set<string>(NETWORK.map((prefix) => `${NOWHERE}.pushInsteadOf=${prefix}`));
  for (const { url, push } of remotes) {
    if (!url) continue;
    // git picks the longest match, so the whole address wins over a rule in your own git settings.
    for (const address of [url, ...spellings(url)]) settings.add(`${NOWHERE}.pushInsteadOf=${address}`);
    // git skips pushInsteadOf for an address set with pushurl.
    if (push) settings.add(`${NOWHERE}.insteadOf=${url}`);
  }
  settings.add(NO_STASH);
  return [...settings];
}

function quote(setting: string): string {
  return `'${setting.replace(/'/g, "'\\''")}'`;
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
  const own = seatGitSettings(remotes).map(quote).join(" ");
  return { GIT_CONFIG_PARAMETERS: env.GIT_CONFIG_PARAMETERS ? `${env.GIT_CONFIG_PARAMETERS} ${own}` : own };
}
