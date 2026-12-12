# AGENTS.md

For AI helpers other than Claude Code (Antigravity, Codex, ...). The full guidance is in
`CLAUDE.md` and `PLAN.md`: read them first. Its rules, especially the safety rules in
PLAN.md A14, apply to you too.

## Code map
Before searching or reading files, use the Graphify map in `graphify-out/`: exact lookups
first (`graphify def NAME`, `graphify outline FILE`, `graphify callers NAME`), then open only
the lines they point to. `graphify query` and `GRAPH_REPORT.md` are broad and noisy. See the
"Code map" section of `CLAUDE.md` and `docs/GRAPHIFY.md`. Don't commit `graphify-out/` changes
in a branch; it is rebuilt on `main` after each merge.
