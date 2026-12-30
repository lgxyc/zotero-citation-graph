# Contributing

Use Node.js 22, npm, Python 3.10+, unzip and the zip command. From the repository root, run

```sh
npm ci && npm run verify
```

Run the browser checks with `npx playwright install chromium --only-shell` and `npm run test:browser`. For a browser preview, open [the full graph](content/graph.html?dev#full) or [the item pane](content/graph.html?dev#ego) locally. Both use sample data. Include the steps you tried, any checks you could not run and, when tested in Zotero, its version in the pull request.

Keep offline regression tests small and use fictional records. Use only the pinned papers for live acceptance. See the [architecture notes](docs/ARCHITECTURE.md) for the boundaries between the host and the graph.

## Development workflow

The coordinator records the requirements, acceptance scope and prior decisions. Clarify material gaps only. A clear user request needs no repeated confirmation. Under the [standing authorization](AGENTS.md#development-workflow), assign a new numbered development session and create a dedicated `.agents/worktrees/<slug>` checkout on `feat/<slug>` from the latest `main`. Respect any narrower instructions for this task throughout the workflow.

## Independent acceptance

After every development change or fix, the coordinator automatically assigns a separate acceptance subagent who did not implement the change. This review is required even when live E2E is not requested. The developer implements and self-tests the change, supplies the commit, requirements, feature list and build instructions, and fixes reported defects. The developer cannot perform or approve acceptance.

The verifier independently compares the commit with the requirements, runs applicable checks and sends a separate report directly to the coordinator. Identify the revision, verdict, supporting evidence and anything unverified. Report defects to the developer and independently recheck each revised commit. Record live E2E separately as unrun when only offline checks were performed. Acceptance authorizes only the verified SHA for push and CI. Unrequested live checks and installation do not gate merging. If a required check is blocked, keep acceptance pending.

## Pre-push and CI

Before each push, review the [CI failure record](docs/ci-failures.md) for applicable checks. Run them and `npm run feature:check` from the accepted checkout. This fetches current `origin/main` and runs CI’s [change check](scripts/check-changes.mjs) on the entire branch, including commit subjects, breaking migration footers, paired guides and whitespace. `npm run verify` alone omits this range check. A failed check blocks the push. Changing a published commit requires separate history rewrite approval.

Push the accepted SHA and open or update the same PR against `main`. Record the GitHub PR number alongside the session number. For each failed CI attempt, including failed reruns, follow these steps without waiting for a prompt.

1. Inspect the failing job and step in that attempt’s logs. Update the [repository record](docs/ci-failures.md) even for infrastructure failures. Mark an unknown cause as pending and investigate. Never bypass checks or rerun blindly. Retry an unchanged SHA only when evidence identifies a transient problem and justifies a retry. Preserve the failure even if the retry passes.
2. Reproduce code defects, fix the demonstrated cause and add or strengthen the relevant regression test, check or guide. For external failures, document the diagnostic and retry conditions without speculative code changes. Run the targeted check and self-checks. Commit the record with the fix or as a documentation change when no code change is needed.
3. Send every revised SHA to the coordinator for fresh independent acceptance. Repeat the pre-push checks, push to the same PR and monitor CI again. Link the verification run and result in the PR. A PR comment, log or test alone cannot replace the repository entry.

## Merge and cleanup

Continue automatically until GitHub confirms the merge. Before merging, compare all failed runs and attempts across PR revisions with the committed record and PR verification links. Resolve pending causes, review the full diff against current `main`, confirm every required check passed and match the PR head to the independently accepted SHA. Acceptance, green CI and queue admission are intermediate states. If a permission or other external blocker prevents progress, report it and leave the task incomplete.

Run `npm run feature:merge -- <PR-number>` from the main worktree to merge, fast-forward local `main` and remove the merged branch and worktree. Report any retained resources. Releases, version tags and shared history rewrites require separate approval.

## Real-paper checks

The independent verifier runs live E2E only at the user's request. Use a disposable library and an isolated desktop that shares no input or clipboard with the daily session. The current macOS commands below use the foreground even with disposable profiles. Obtain explicit permission before opening windows, changing focus, using the host keyboard, mouse or clipboard, or running `feature:deliver`, which also installs and restarts daily Zotero. Without isolation or permission, leave the affected checks and delivery pending. Daily installation and restart each require explicit permission. These operations are separate from the automatic merge workflow.

For every feature, record its user entry point, trusted clicks, selections, typing, scrolling, saves and reopen steps as applicable. Automate setup only for the environment, sample cache and plugin installation. Read application state only to locate controls and check results. Do not invoke internal business functions, set DOM values, write the database, inject history or prefill answers. Use the actual PDF, model output, page references and saved content. Exercise public MCP and CLI commands and verify their effects.

Report the revision, XPI digest, Zotero version, paper source and hash, command and prerequisites for replay. Link each assertion to its log and original screenshots in durable storage outside the worktree. Preserve failed attempts and explain blocked or untested features separately. A targeted rerun cannot replace the full delivery gate.

Use Zotero 10 with Chinese menus on macOS, Swift, Poppler (`pdftoppm`), Accessibility permission for the native menu driver and a logged-in Codex CLI with at least two available models including a vision-capable default. Keep the desktop unlocked and run one suite at a time. Run the following command with a new output directory after building the plugin.

```sh
npm run test:real -- /Applications/Zotero.app/Contents/MacOS/zotero build/zotero-research-workspace-*.xpi build/real-e2e/review-1
```

The first run downloads [Attention Is All You Need v7](https://arxiv.org/pdf/1706.03762v7) and its graph companion [BERT v2](https://arxiv.org/pdf/1810.04805v2) into `~/.cache/zotero-research-workspace/papers`. Reuse these files or supply a cache directory with `--papers`. The [paper manifest](scripts/zotero/papers.json) contains DataCite metadata, source URLs and SHA-256 digests. A mismatch stops the run and leaves the cached file intact. The filters case also imports the fixed [Tensor2Tensor record](https://arxiv.org/abs/1803.07416v1) without a PDF to exercise shared authors. Only this case supplies arXiv as the publication and topic tags in the imported BibTeX.

Each case starts a disposable profile. The driver installs the built XPI, sizes the window and uses Gecko mouse, keyboard and wheel input. The profile uses Gecko context menus so keyboard selection is observable. The import shortcut reads BibTeX and a local file reference from the macOS clipboard. The helper restores the original clipboard formats unless another application has changed them. The checks compare each imported PDF byte for byte with its pinned original. The model checks send public paper text, a figure crop and questions through the local Codex login and consume quota.

| Case | User actions and assertions | Evidence in the output directory |
| --- | --- | --- |
| All | Import with Command-Option-Shift-I. Check the trusted command, metadata, attachment, page count and first-page text. | `inputs.json`, `<case>.json`, `<case>-import-*.png` |
| `graph` | Select both rows and relate them from the context menu. Open the graph from the toolbar, zoom, fit, hide and restore the sidebar, toggle arrows, filter by year, search, play, inspect the 2017–2018 timeline, reload and locate BERT in the library. | `graph-selected.png`, `graph-settings.png`, `graph-search.png`, `graph-graph.png`, `graph-timeline.png`, `graph-located.png` |
| `graph` | Open the item pane, hover over the reference, follow it and check the reciprocal group. Open the full graph and check the focused paper and highlighted link. | `graph-pane.png`, `graph-preview.png`, `graph-pane-reverse.png`, `graph-pane-graph.png` |
| `graph` | Create a parent and child collection, add both papers only to the child and check that the parent graph groups both papers under that child. Open the parent from its context menu, then switch to the child and the library. | `graph-tree.png`, `graph-parent-graph.png`, `graph-child-graph.png` |
| `graph` | Open preferences, reject an incomplete reading rule, save a title rule, discard a reset and reopen preferences to check persistence. | `graph-preferences.png`, `graph-reading-rule.png` |
| `annotation` | Open the PDF through the graph, drag over “We compute the dot products” on page 4, highlight, return to page 1, search excerpts, save a color meaning and jump back to page 4. | `annotation-equation.png`, `annotation-highlight.png`, `annotation-excerpt.png`, `annotation-jump.png` |
| `chat` | Switch and restore the model, ask about the abstract with automatic retrieval, follow the exact quotation from page 3, verify temporary highlighting and export a linked child note. Add the side answer to that same note behind the chat panel, create a second session, close and reopen the panel, and recover the draft and both conversations. | `chat-model.png`, `chat-chat.png`, `chat-note.png`, `chat-history.png`, `chat-side-chat.png` |
| `selection` | Select the dot-product passage on page 4, open Ask Codex from the selection popup, ask using only that passage and verify the excerpt. Start another session and check that automatic retrieval includes page 4 among its six pages. | `selection-passage.png`, `selection-selection.png`, `selection-auto.png` |
| `bilingual` | Open the bilingual panel with an empty cache, check the displayed Chinese abstract and BLEU scores 28.4 and 41.8, then scroll both panes and check their positions. Resize the split, reopen the translation, check cache reuse, cancel and save glossary changes and check the language after reopening. | `bilingual-bilingual.png`, `bilingual-settings.png` |
| `research` | Open the selected papers from the item context menu. Select both graph nodes, edit the comparison prompt, verify page 1 citations for both retrieved sources, save a standalone note with both PDF links and follow the second one to the BERT PDF. | `research-compare.png`, `research-answer.png`, `research-note.png`, `research-source.png` |
| `vision` | Cancel capture, crop Figure 2 on page 4, zoom the preview, ask about the labels and color, reopen the chat and check image and reply equality. Return to page 1 and follow the image link to the original rectangle. Quote the screenshot alone, remove it, then reuse the prompt and remove its attached image. | `vision-crop.png`, `vision-zoom.png`, `vision-answer.png`, `vision-jump.png`, `vision-quoted.png` |
| `dialog` | Float, pin and dock the chat with a draft. Retry an answer, branch, stop a follow-up, rename and pin the branch. Search history and recover the original answer. | `dialog-floating.png`, `dialog-pinned.png`, `dialog-branch.png`, `dialog-stopped.png`, `dialog-search.png` |
| `summary` | Create a child note from the abstract, double-click its graph summary and save. Check conflicts after an external edit, open-note protection, switch editors, retry, then reopen the source note and compare the complete markup and the other note. | `summary-original.png`, `summary-editing.png`, `summary-blocked.png`, `summary-saved.png`, `summary-reopened.png` |
| `filters` | Pan, drag a timeline paper and check the connecting edge. Filter by year, reading status, venue, author, type and tag. Check inclusion, exclusion, unions and intersections. Toggle shared authors and select one by node and another by keyboard. | `filters-drag.png`, `filters-intersection.png`, `filters-union.png`, `filters-exclude.png`, `filters-authors.png` |
| `prompts` | Add BERT via @, remove it and add it through related papers. Type `/` to insert a built-in prompt, save a custom command, reopen it and ask for both architectures. Check the answer through graph details, the graph rail and the library rail. | `prompts-details.png`, `prompts-graph.png`, `prompts-library.png`, `prompts-mention.png`, `prompts-saved.png`, `prompts-answer.png` |
| `tools` | Use macOS Accessibility on the isolated process to press the native Tools submenu entries. Verify trusted commands, both selected papers, the new collection graph and settings. | `tools-items.png`, `tools-collection.png`, `tools-settings.png` |
| `saved` | Open Advanced Search, save a BERT search and reopen its graph. Check that Attention is excluded. | `saved-graph.png` |
| `paste` | Paste an external PNG cropped from Figure 2, ask about the diagram and reopen the chat. Check labels and the absence of a page link. Quote and remove the pasted image. | `paste-restored.png`, `paste-quoted.png` |
| `recovery` | Translate with an empty read-only cache, restore directory permissions and press Retry. Compare the visible translation with the saved text. | `recovery-readonly.png`, `recovery-recovered.png` |
| `ranges` | Highlight on page 4. Use `/摘要初筛` to check that a missing abstract does not fall back to the PDF. Ask about page 1 with automatic retrieval, then use `/梳理批注` and `/论文精读` to check the highlight and all 15 pages. Check citations, cancel a revision and cancel then confirm deletion. | `ranges-abstract.png`, `ranges-auto.png`, `ranges-annotations.png`, `ranges-full.png`, `ranges-deleted.png` |
| `restart` | Quit normally, restart the same profile in a new process and reopen the paper. Compare both chats and drafts. Continue to turn eight and inspect the automatic summary. | `restart-restored.png`, `restart-compressed.png` |

Append `--case <name>` to diagnose a single case. Local `feature:deliver` runs all default cases against the combined candidate before quitting Zotero. A failed case blocks installation. For desktop interruptions such as a lost window focus, an obscured control or a prematurely closed menu, the runner keeps the failure log and screenshot under `<case>-interrupted-<attempt>` and retries the whole case in a fresh profile at most twice. Each attempt verifies the same XPI digest. MCP checks, model answers and data assertions do not get automatic retries. Evidence is saved under `build/real-e2e/`. CI runs offline checks without a daily profile or a Codex login.

The optional extraction checks require additional local tools. For `scan` and `ocr`, run `bash scripts/zotero/derive.sh "$HOME/.cache/zotero-research-workspace/papers/1706.03762v7.pdf" build/derived` with Ghostscript, Poppler, Tesseract English and qpdf. Add `--case scan --case ocr --derivatives build/derived` to the test command. The first derivative must have no text. The plugin should request OCR. The second contains an external OCR layer. Verify the dot product answer and the jump from page 1 to page 4.

For `--case mineru`, first parse the pinned original with `mineru parse "$HOME/.cache/zotero-research-workspace/papers/1706.03762v7.pdf" --tier advanced --pages all --limit 1000000 --wait 900 --json`. Run Zotero with the same local MinerU environment. Choose `/MinerU` in the composer. Verify that the saved answer uses MinerU and the citation opens page 4. Inspect `<case>.json` and `<case>-*.png` for each check.

For MCP changes, install the built server ZIP in an isolated Python environment and add `--mcp-python /absolute/path/to/venv/bin/python` to the full run. The graph case enables the disposable profile’s local API on a temporary loopback port. A sandbox restricts the server and CLI to that port. The stdio client checks title, DOI, item key, citation key, partial queries, author search, metadata and PDF attachments. It checks empty tags, collections, notes and annotations before creating any collections. The read-only SQLite backend runs without network access and checks the abstract and page 4. The CLI searches for Vaswani and must return the same item key.

The local API rejects the tag update and note creation requests without a server ID (HTTP 428). The client checks that metadata and child items are unchanged. The local-mode check then verifies write capabilities and BibTeX export on the same temporary port. To test authorized writes separately, add `--case graph --single-write` with `--mcp-python` and manually choose **Allow** once for **Zotero MCP isolated** in the disposable instance. This creates one tagged note, checks it over stdio and selects it in Zotero. Do not choose **Always Allow**. Never redirect these tests to the daily instance. Tool registration alone does not establish behavior.

## Venue directory

Run `python3 -B scripts/import-ccf.py <path-to-2026-ccf-journal.md>` to rebuild `content/ccf-venues.js` from the 2026 CCF Markdown directory. The importer checks the table counts and keeps distinct A and B entries. Run `node --test tests/labels.test.cjs` to check full names and ambiguous abbreviations.

## Optional skills

The distribution contains standalone folders for [Zotero MCP](toolkit/.agents/skills/zotero-mcp/SKILL.md), [Link Paper](toolkit/.agents/skills/link-paper/SKILL.md) and [MinerU](toolkit/.agents/skills/mineru/SKILL.md). Each folder includes its own instructions and resources.

When `.agents/skills/link-paper` and `.agents/skills/zotero-mcp` are local symlinks, edit their targets. Run `python3 scripts/sync-skills.py --sync` to export the tracked file list into `toolkit/.agents/skills/`. Review the exported diff before committing. The build checks linked sources for changes. A fresh clone builds directly from the tracked files.

## Distribution

Local builds default to the public lgxyc/zotero-research-workspace update feed. For a fork, use `GITHUB_REPOSITORY=owner/repo npm run build`. Replace `owner/repo` with the repository that will publish the release. Building locally does not publish anything. Check the generated URLs before distributing the package.

Verify the homepage and update feed in the packaged manifest and the versioned XPI link in `build/updates.json`. Preserve redirects for existing installations, published asset names, the add-on ID and the existing preference and storage keys.

Retain the [license](LICENSE) and [third-party notices](THIRD_PARTY_NOTICES.md) when redistributing the plugin.

To check the packaged MCP server, install the server ZIP into a fresh Python environment and run `python scripts/check-mcp.py` in that environment. This lists tools over stdio without reading library records.

## Graph opening benchmark

Run `python3 -B scripts/zotero/benchmark.py <Zotero-binary> <plugin.xpi> 50 250 750` against each build on the same machine. Repeat the sizes for independent runs. Each size starts a disposable profile with two collections of fictional papers with abstracts. The first collection is a chain and the second is a binary tree. The probe opens the toolbar graph, closes and reopens it, then switches collections. It waits for the requested scope, positioned nodes, paths and two animation frames, then clicks a node and checks its details. The output gives elapsed milliseconds and the longest gap between 10 ms main-window timer callbacks, including the final sample. Process startup and fixture creation are outside the interval.
