# Code map (Graphify)

[Graphify](https://github.com/safishamsi/graphify) turns the code into a map: every file,
function and component, what calls what, and which files belong together. AI helpers read the
map first and open only the lines they need, instead of re-reading the whole repo each time.

## What's in the repo

- `graphify-out/GRAPH_REPORT.md`: a one-page summary (main hubs, groups of related files).
- `graphify-out/graph.json`: the full map that the `graphify` commands search.
- `.github/workflows/code-map.yml`: rebuilds both after every merge to `main` and commits
  them as "Update code map". It reads the code's structure only (no AI, no keys) and takes
  about 30 seconds, so it costs very few of the private repo's Actions minutes. Merges that
  change only Markdown or `docs/` skip it.
- `.claude/settings.json` + `.claude/hooks/graphify-setup.sh`: cloud Claude sessions install
  the `graphify` command when they start. When the hook doesn't fire (a session with several
  repos side by side), `CLAUDE.md` tells Claude to run the script itself.
- `AGENTS.md`: the same pointer for Antigravity and other helpers.
- `.gitattributes`: hides the map from GitHub diffs, so pull requests stay readable.

Everything else Graphify writes into `graphify-out/` (`graph.html`, caches) is git-ignored.

## Using it on your computer

You need Python 3.10 or newer.

Windows (PowerShell):

```powershell
cd "path\to\Roundtable"
git pull
py -m pip install --user graphifyy==0.9.129
py -m graphify update .
```

Mac (Terminal):

```bash
cd "path/to/Roundtable"
git pull
python3 -m pip install --user graphifyy==0.9.129
graphify update .        # refresh the map for your local code (a few seconds, free)
```

If `graphify` isn't found after installing, use `py -m graphify` (Windows) or
`python3 -m graphify` (Mac) in place of `graphify`.

`graphify update .` also writes `graphify-out/graph.html`. Double-click it to explore the map
in your browser. Don't commit changes to `graphify-out/` from your computer; `main` rebuilds it.

Handy commands (most exact first):

- `graphify def checkStart`: where something is defined.
- `graphify outline server/runs/manager.ts`: every symbol in a file, with line numbers.
- `graphify callers redactSecrets`: everything that calls it.
- `graphify query "how does the Chair check a run"`: a broad look at a feature. Good for
  getting your bearings, but noisy; don't trust it to say something is unused.

## Browsing it in Obsidian (optional)

1. Install Obsidian from https://obsidian.md (free).
2. Build the vault, outside the repo so it never gets committed:
   - Windows: `py -m graphify export obsidian --dir "$HOME\Documents\Roundtable-Code-Map"`
   - Mac: `graphify export obsidian --dir ~/Documents/Roundtable-Code-Map`
3. In Obsidian: **Open folder as vault** and pick that `Roundtable-Code-Map` folder. Choose
   **Trust author** if asked.
4. Open **Graph view** (left sidebar, or Ctrl/Cmd+G) to see every file and function as dots
   and lines. `graph.canvas` in the vault is a laid-out version by group. Click any note to
   see what it connects to.
5. To refresh later: `git pull`, then run step 2 again (it overwrites the vault).
