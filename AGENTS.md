# Zotero Research Workspace

Protect existing edits and the index. Inspect status, staged changes and worktrees first.

Read the [architecture notes](docs/ARCHITECTURE.md) and [contribution guide](CONTRIBUTING.md). Preserve user settings across migrations. Use fictional records for offline regression and performance tests. Use the pinned public papers for live acceptance and its screenshots. Keep personal data and credentials private. Keep optional skills in `.agents/skills/` and MCP components in `.agents/mcp/`, independent of the plugin.

Reproduce bugs before fixing them. Update both guides for user-visible changes. Describe migration steps for breaking changes.

## Local commits

Local commits are authorized by default. Commit each independent change promptly after verification so it can be reviewed and reverted separately. Include its tests and documentation in the same commit. Review the staged diff, run `git diff --cached --check` and commit only the files or hunks owned by the task. Respect explicit read-only or no-commit requests. Obtain explicit approval before pushing.

## Documentation

Use the conversation to understand the task. Include only information that serves the document’s readers. Write from an objective third-person perspective. Describe observable behavior, prerequisites and results directly. Use imperative steps for procedures. Omit personal opinions, unsolicited recommendations, suggested next steps and defensive disclaimers. State what a result means and the conditions under which it applies.

## Independent acceptance

After every development change or fix, the coordinator automatically assigns acceptance to a separate subagent who did not implement the change, even when no live E2E run is requested. The development session implements, self-tests and fixes the change, then supplies the commit, requirements, feature list and build instructions. It must not perform or sign off its own acceptance.

The verifier independently reviews the commit against the requirements, runs applicable checks and reports the verdict, evidence and unverified items directly to the coordinator. Return defects to the developer and repeat independent verification on each revised commit. Never report offline review as a live E2E pass or use it to bypass delivery gates.

Run real end-to-end checks only when the user requests them. Use an isolated desktop and disposable library. A separate profile alone still shares the desktop. Obtain explicit permission before any foreground window, focus change, host clipboard or keyboard use, or daily Zotero restart. If isolation or permission is unavailable, leave the affected checks and delivery pending. Never bypass a gate.

During live E2E, follow the [real-paper checks](CONTRIBUTING.md#real-paper-checks) for every user-facing feature. Reuse the pinned original PDF and verify its digest. Drive visible controls with trusted input and exercise MCP and CLI through public clients. Never substitute internal calls, direct state changes, fabricated content or offline fixtures for user actions. Record the steps, assertions, original screenshots, logs and rerun instructions for each feature, including failures and untested paths.

## Feature development

1. Confirm the user's requirements and acceptance criteria with them. Once confirmed, create a dedicated worktree at `.agents/worktrees/<slug>` on a new branch `feat/<slug>` from the latest `main`, with explicit authorization for both.
2. Complete the implementation, regression tests and documentation. Review the staged diff, run `git diff --cached --check` and commit the feature as one atomic commit with an imperative subject in English.
3. Obtain the independent report for the commit. Before delivery, require a user-requested live run of the committed plugin in an isolated Zotero profile. For MCP changes, include public client checks against the disposable library with `--mcp-python`.
4. With explicit permission for foreground acceptance, installation and a normal daily restart, have the independent verifier run `npm run feature:deliver -- --feature "<clean feature checkout>" --profile "<absolute daily profile path>"` before manual review. On first delivery identify the existing build with `--installed-commit <revision>` (add `--installed-stamped` for a stamped build), or use an independently verified prior review artifact with `--installed-xpi <path> --base <previous feature revision>`. Never use a copy of an unknown installed package as evidence. For a revision missing from the local review record, specify its prior feature commit with `--base`.
5. Preserve other pending features. Verify the combined package in isolation before closing Zotero and require a matching daily startup receipt. Do not create plugin backups. Rebuild from Git for rollback. Stop on unknown builds, conflicts or verification failures. Keep daily profiles out of automated tests and CI.
6. Report the commit, Zotero version, results and limitations. Wait for manual review and explicit approval. Fold requested changes into the feature commit and repeat verification and delivery.
7. After approval, review the full diff against the latest `main` and push the feature branch for a pull request. Recheck affected behavior after resolving conflicts.
8. From the main worktree, use `npm run feature:merge -- <PR-number>` for the approved merge. This local entry point owns synchronization and cleanup. Web merges and queued merges that finish later require the same command after GitHub confirms the merge. Report any resources retained and why. Never force cleanup.

Obtain separate approval for releases, version tags and shared history rewrites.
