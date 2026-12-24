# Contributing

Use Node.js 22, npm, Python 3.10+, unzip and the zip command. From the repository root, run

```sh
npm ci && npm run verify
```

Run the browser checks with `npx playwright install chromium --only-shell` and `npm run test:browser`. For a browser preview, open [the full graph](content/graph.html?dev#full) or [the item pane](content/graph.html?dev#ego) locally. Both use sample data. For changes to Zotero integration, install the built XPI in a test profile. Include the Zotero version, steps you tried and any checks you could not run in the pull request.

Keep regression tests small and use fictional records. See the [architecture notes](docs/ARCHITECTURE.md) for the boundaries between the host and the graph.

## Optional skills

The distribution contains standalone folders for [Zotero MCP](toolkit/.agents/skills/zotero-mcp/SKILL.md), [Link Paper](toolkit/.agents/skills/link-paper/SKILL.md) and [MinerU](toolkit/.agents/skills/mineru/SKILL.md). Each folder includes its own instructions and resources.

When `.agents/skills/link-paper` and `.agents/skills/zotero-mcp` are local symlinks, edit their targets. Run `python3 scripts/sync-skills.py --sync` to export the tracked file list into `toolkit/.agents/skills/`. Review the exported diff before committing. The build checks linked sources for changes. A fresh clone builds directly from the tracked files.

## Distribution

Local builds default to the public lgxyc/zotero-citation-graph update feed. For a fork, use `GITHUB_REPOSITORY=owner/repo npm run build`. Replace `owner/repo` with the repository that will publish the release. Building locally does not publish anything. Check the generated URLs before distributing the package.

Retain the [license](LICENSE) and [third-party notices](THIRD_PARTY_NOTICES.md) when redistributing the plugin.

To check the packaged MCP server, install the server ZIP into a fresh Python environment and run `python scripts/check-mcp.py` in that environment. This lists tools over stdio without reading library records.

## Graph opening benchmark

Run `python3 -B scripts/zotero/benchmark.py <Zotero-binary> <plugin.xpi> 50 250 750` against each build on the same machine. Repeat the sizes for independent runs. Each size starts a disposable profile with two collections of fictional papers with abstracts. The first collection is a chain and the second is a binary tree. The probe opens the toolbar graph, closes and reopens it, then switches collections. It waits for the requested scope, positioned nodes, paths and two animation frames, then clicks a node and checks its details. The output gives elapsed milliseconds and the longest gap between 10 ms main-window timer callbacks, including the final sample. Process startup and fixture creation are outside the interval.
