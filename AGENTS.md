# Zotero Citation Graph

Protect existing edits and the index. Inspect status, staged changes and worktrees first. With explicit branch and worktree authorization, isolate each feature from current main in `.agents/worktrees/<slug>` on `feat/<slug>`. Keep related implementation, regression tests and documentation together.

Read the [architecture notes](docs/ARCHITECTURE.md) and [contribution guide](CONTRIBUTING.md). Preserve user settings across migrations. Use fictional records for fixtures and screenshots. Keep personal data and credentials private. Keep optional skills in `.agents/skills/` and MCP components in `.agents/mcp/`, independent of the plugin.

Reproduce bugs before fixing them. Update both guides for user-visible changes. Review the staged diff and run `git diff --cached --check` before each focused commit. Write in English with an imperative subject. Describe migration steps for breaking changes.

With authorization, review the full diff against current main and merge through a passing pull request. Recheck affected behavior after resolving conflicts and verify the merged main. Report pending checks, limitations and the Zotero version used. Before cleanup, run `git branch --no-merged main` and check worktree status. Remove only clean, merged worktrees and use `git branch -d`. Verify the resulting main commit separately for squash merges. Never force cleanup.

Obtain separate approval for releases, version tags and shared history rewrites.
