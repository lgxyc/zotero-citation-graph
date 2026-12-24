# Zotero Citation Graph

Protect existing edits and the index. Inspect status, staged changes and worktrees first.

Read the [architecture notes](docs/ARCHITECTURE.md) and [contribution guide](CONTRIBUTING.md). Preserve user settings across migrations. Use fictional records for fixtures and screenshots. Keep personal data and credentials private. Keep optional skills in `.agents/skills/` and MCP components in `.agents/mcp/`, independent of the plugin.

Reproduce bugs before fixing them. Update both guides for user-visible changes. Describe migration steps for breaking changes.

## Feature development

1. Confirm the user's requirements and acceptance criteria with them. Once confirmed, create a dedicated worktree at `.agents/worktrees/<slug>` on a new branch `feat/<slug>` from the latest `main`, with explicit authorization for both.
2. Complete the implementation, regression tests and documentation. Review the staged diff, run `git diff --cached --check` and commit the feature as one atomic commit with an imperative subject in English.
3. Build the XPI from that commit, install it in a Zotero test profile and verify the feature against the acceptance criteria in Zotero. Fix any failures and repeat the installation and tests.
4. Once verification passes, report the Zotero version, test results, pending checks and limitations. Wait for the user's manual review and explicit approval. If the user requests changes, incorporate them into the single feature commit, reinstall and retest before returning it for review.
5. After approval, review the full diff against the latest `main` and push the feature branch for a pull request. Recheck affected behavior after resolving conflicts. Once CI passes, merge through the pull request to update remote `main`, then sync and verify local `main`.

Before cleanup, run `git branch --no-merged main` and check worktree status. Remove only clean, merged worktrees and use `git branch -d`. Verify the resulting main commit separately for squash merges. Never force cleanup.

Obtain separate approval for releases, version tags and shared history rewrites.
