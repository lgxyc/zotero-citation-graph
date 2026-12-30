# Zotero Research Workspace

Protect existing edits and the index. Inspect status, staged changes and worktrees first.

Read the [architecture notes](docs/ARCHITECTURE.md) and [contribution guide](CONTRIBUTING.md). Preserve user settings across migrations. Use fictional records for offline regression and performance tests. Use the pinned public papers for live acceptance and its screenshots. Keep personal data and credentials private. Keep optional skills in `.agents/skills/` and MCP components in `.agents/mcp/`, independent of the plugin.

Reproduce bugs before fixing them. Update both guides for user-visible changes. Describe migration steps for breaking changes.

## Feature development

1. Before development, define the user's task in its real-world context and what success looks like. Study how mature products and exemplary open-source projects support the same task. Compare complete workflows, interaction feedback and visual presentation. Examine their architecture and performance optimizations.
2. Follow familiar user conventions and keep interactions and visual style consistent with Zotero. Reuse native Zotero capabilities first. Work within plugin constraints to fill only the gaps that prevent users from completing the task. Avoid duplicate entry points and unnecessary features.
3. Prefer proven approaches. When several are viable, establish a baseline and run reproducible comparisons with the same representative inputs and operating conditions. Use the results to explain the choice, weighing effectiveness in practice, performance, resource use and maintenance cost.
4. During acceptance, evaluate the complete workflow from the user's perspective, including normal use, edge cases and recovery from failures. Check feedback and performance throughout. Assess usability, completeness, stability and engineering quality. Follow the [authorization requirements for live checks](#optional-live-checks-and-installation).

## Local commits

Local commits are authorized by default. Commit each independent change promptly after verification so it can be reviewed and reverted separately. Include its tests and documentation in the same commit. Review the staged diff, run `git diff --cached --check` and commit only the files or hunks owned by the task. Task-specific user restrictions override standing authorization at every step, including read-only, no-commit, no-push and no-merge requests.

## Documentation

Use the conversation to understand the task. Include only information that serves the document’s readers. Write from an objective third-person perspective. Describe observable behavior, prerequisites and results directly. Use imperative steps for procedures. Omit personal opinions, unsolicited recommendations, suggested next steps and defensive disclaimers. State what a result means and the conditions under which it applies.

## Development workflow

1. The coordinator summarizes the requirements, acceptance criteria and decisions already confirmed. Proceed without asking again when the user has clearly requested the work and the scope is unambiguous. Resolve material uncertainties with the user before delegating.
2. Assign each task to a new numbered development session with its own worktree at `.agents/worktrees/<slug>` and branch `feat/<slug>` from the latest `main`. Standing authorization covers creating both. Track the session number separately from the PR number assigned by GitHub.
3. The development session implements the change, updates tests and documentation, runs self-checks and commits with an imperative English subject such as `docs: clarify acceptance requirements`. Supply the exact commit SHA, requirements, feature list, build instructions and self-check results to the coordinator.
4. The coordinator assigns [independent acceptance](CONTRIBUTING.md#independent-acceptance) after every change or fix to a subagent who did not implement it. The developer cannot perform or approve acceptance. The verifier reports the SHA, verdict, evidence and unverified items directly to the coordinator. Return failures to the developer for correction and independent retesting. Passing all agreed criteria authorizes the exact SHA for push and CI only.
5. Follow the [pre-push and CI procedure](CONTRIBUTING.md#pre-push-and-ci) before every push. Automatically push the accepted SHA and open or update the same PR against `main`. Link the actual PR number to the session. For every failed attempt, including retries and infrastructure failures, inspect the logs and update the [repository failure record](docs/ci-failures.md). Fix the cause, self-test, commit and return to step 4 for every revision, including documentation and conflict resolutions. Continue without waiting for user input.
6. Review the full diff against the latest `main`, reconcile all failed attempts with the record, confirm required CI passed and verify the PR head equals the accepted SHA. From the main worktree, run `npm run feature:merge -- <PR-number>` without another approval. This command owns the merge, fast-forward synchronization and cleanup. For web or queued merges, run it after GitHub confirms the merge. Report the commit, PR, checks and any retained resources with the reason. Never force cleanup. The task is complete only after GitHub confirms the merge. If blocked, report the blocker and keep the task open.

Releases, version tags and shared history rewrites require separate approval.

## Optional live checks and installation

Live E2E, foreground access and daily installation are outside automatic merge authorization. Unrequested operations do not block merging. Never waive an explicitly required check or substitute offline results for live evidence. If isolation or permission is missing, leave the affected operation pending and block acceptance when it requires that operation.

Run live E2E only at the user's request. Have the independent verifier follow the [real-paper checks](CONTRIBUTING.md#real-paper-checks) on an isolated desktop with a disposable library. A separate profile alone still shares the desktop. Obtain explicit permission for foreground windows, focus changes and host input or clipboard access. For every user-facing feature, verify the pinned original PDF digest and exercise visible controls with trusted input. Never substitute internal calls, direct state changes, fabricated content or offline fixtures for user actions. Preserve original screenshots, logs, assertions and replay steps, including failures and untested paths. For MCP changes include public MCP and CLI checks with `--mcp-python`.

With explicit permission for foreground acceptance, installation and a normal daily restart, have the independent verifier run `npm run feature:deliver -- --feature "<clean feature checkout>" --profile "<absolute daily profile path>"`. On first delivery identify the existing build with `--installed-commit <revision>` (add `--installed-stamped` for a stamped build), or use an independently verified prior review artifact with `--installed-xpi <path> --base <previous feature revision>`. Never use a copy of an unknown installed package as evidence. For a revision missing from the local review record, specify its prior feature commit with `--base`.

Preserve other pending features. Verify the combined package in isolation before closing Zotero and require a matching daily startup receipt. Do not create plugin backups. Rebuild from Git for rollback. Stop on unknown builds, conflicts or verification failures. Keep daily profiles out of automated tests and CI.

Report the installed revision, Zotero version, results and limitations.
