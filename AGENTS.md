# Zotero Citation Graph

Protect existing edits and the index. Inspect status, staged changes and worktrees first.

Read the [architecture notes](docs/ARCHITECTURE.md) and [contribution guide](CONTRIBUTING.md). Preserve user settings across migrations. Use fictional records for fixtures and screenshots. Keep personal data and credentials private. Keep optional skills in `.agents/skills/` and MCP components in `.agents/mcp/`, independent of the plugin.

Reproduce bugs before fixing them. Update both guides for user-visible changes. Describe migration steps for breaking changes.

## Local commits

Local commits are authorized by default. Commit each independent change promptly after verification so it can be reviewed and reverted separately. Include its tests and documentation in the same commit. Review the staged diff, run `git diff --cached --check` and commit only the files or hunks owned by the task. Respect explicit read-only or no-commit requests. Obtain explicit approval before pushing.

## Documentation

Use the conversation to understand the task. Include only information that serves the document’s readers. Write from an objective third-person perspective. Describe observable behavior, prerequisites and results directly. Use imperative steps for procedures. Omit personal opinions, unsolicited recommendations, suggested next steps and defensive disclaimers. State what a result means and the conditions under which it applies.

## Feature development

1. Confirm the user's requirements and acceptance criteria with them. Once confirmed, create a dedicated worktree at `.agents/worktrees/<slug>` on a new branch `feat/<slug>` from the latest `main`, with explicit authorization for both.
2. Complete the implementation, regression tests and documentation. Review the staged diff, run `git diff --cached --check` and commit the feature as one atomic commit with an imperative subject in English.
3. Verify the committed plugin against the acceptance criteria in an isolated Zotero profile. Fix failures and retest.
4. Feature development includes local installation and a normal Zotero restart without separate confirmation. Before requesting manual review, run `npm run feature:deliver -- --feature "<clean feature checkout>" --profile "<absolute daily profile path>"` from the checkout containing the delivery command. On first delivery identify the existing build with `--installed-commit <revision>` (add `--installed-stamped` for a stamped build), or use an independently verified prior review artifact with `--installed-xpi <path> --base <previous feature revision>`. Never use a copy of an unknown installed package as evidence. For a revision missing from the local review record, specify its prior feature commit with `--base`.
5. Preserve other pending features. Verify the combined package in isolation before closing Zotero and require a matching daily startup receipt. Do not create plugin backups. Rebuild from Git for rollback. Stop on unknown builds, conflicts or verification failures. Keep daily profiles out of automated tests and CI.
6. Report the commit, Zotero version, results and limitations. Wait for manual review and explicit approval. Fold requested changes into the feature commit and repeat verification and delivery.
7. After approval, review the full diff against the latest `main` and push the feature branch for a pull request. Recheck affected behavior after resolving conflicts.
8. From the main worktree, use `npm run feature:merge -- <PR-number>` for the approved merge. This local entry point owns synchronization and cleanup. Web merges and queued merges that finish later require the same command after GitHub confirms the merge. Report any resources retained and why. Never force cleanup.

Obtain separate approval for releases, version tags and shared history rewrites.
