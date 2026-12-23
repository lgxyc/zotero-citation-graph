# Contributing

Use Node.js 22, npm, Python 3.10+, unzip and the zip command. From the repository root, run

```sh
npm ci && npm run verify
```

For a browser preview, open [the full graph](content/graph.html?dev#full) or [the item pane](content/graph.html?dev#ego) locally. Both use sample data. For changes to Zotero integration, install the built XPI in a test profile. Include the Zotero version, steps you tried and any checks you could not run in the pull request.

Keep regression tests small and use fictional records. For changes to relationship handling, check one-sided links, missing years and ties. For reading rules, check conflicting matches and the fallback. See the [architecture notes](docs/ARCHITECTURE.md) for the boundaries between the host and the graph.

## Optional skills

[zotero-mcp](.agents/skills/zotero-mcp/SKILL.md), [link-paper](.agents/skills/link-paper/SKILL.md) and [mineru](.agents/skills/mineru/SKILL.md) have separate setup and usage instructions. None is required to run the plugin. When editing a skill, update its own instructions and test it independently.

## Distribution

Local builds default to the public lgxyc/zotero-citation-graph update feed. For a fork, use `GITHUB_REPOSITORY=owner/repo npm run build`. Replace `owner/repo` with the repository that will publish the release. Building locally does not publish anything. Check the generated URLs before distributing the package.

Retain the [license](LICENSE) and [third-party notices](THIRD_PARTY_NOTICES.md) when redistributing the plugin.

To check the packaged MCP server, install the server ZIP into a fresh Python environment and run `python scripts/check-mcp.py` in that environment. This lists tools over stdio without reading library records.
