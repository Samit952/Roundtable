#!/usr/bin/env bash
# Installs the Graphify CLI in Claude Code cloud sessions, so `graphify def/callers/outline`
# work against the committed code map (graphify-out/graph.json). Local sessions are left
# alone: install it yourself there (see docs/GRAPHIFY.md).
#
# This hook only runs when Roundtable is the session's own folder. A cloud session that
# clones several repos side by side doesn't load it, so CLAUDE.md also says to run this
# script by hand when `graphify` is missing:  bash .claude/hooks/graphify-setup.sh
set -u
VERSION="0.9.129"
if [ -z "${CLAUDE_CODE_REMOTE:-}" ] && [ "${1:-}" != "--force" ] && [ -n "${CLAUDE_PROJECT_DIR:-}" ]; then
  exit 0 # local hook run: leave the user's machine alone
fi
command -v graphify >/dev/null 2>&1 && exit 0
for try in \
  "python3 -m pip install --quiet --disable-pip-version-check graphifyy==$VERSION" \
  "python3 -m pip install --quiet --disable-pip-version-check --user graphifyy==$VERSION" \
  "python3 -m pip install --quiet --disable-pip-version-check --break-system-packages graphifyy==$VERSION" \
  "uv tool install --quiet graphifyy==$VERSION"; do
  if $try >/dev/null 2>&1; then
    export PATH="$HOME/.local/bin:$PATH"
    if command -v graphify >/dev/null 2>&1; then
      echo "graphify $VERSION installed"
      exit 0
    fi
  fi
done
echo "graphify install failed; read graphify-out/GRAPH_REPORT.md and use the file paths in it" >&2
exit 0
