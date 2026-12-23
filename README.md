<p align="center">
  <img src="assets/citation-graph.svg" width="100%" alt="Zotero Citation Graph">
</p>

<p align="center"><strong>Follow a paper through your Zotero library, from its earliest connections to the work that came next.</strong></p>

<p align="center">
  <a href="README.zh-CN.md">简体中文</a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="#research-with-an-agent">Agent setup</a> ·
  <a href="docs/guide.md">User guide</a> ·
  <a href="https://github.com/lgxyc/zotero-citation-graph/releases/latest">Downloads</a>
</p>

<p align="center">
  <a href="https://github.com/lgxyc/zotero-citation-graph/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/lgxyc/zotero-citation-graph?logo=github&amp;color=8250df"></a>
  <a href="manifest.json"><img alt="Zotero 7 to 10" src="https://img.shields.io/badge/Zotero-7–10-cc2936?logo=zotero&amp;logoColor=white"></a>
  <a href="https://github.com/lgxyc/zotero-citation-graph/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/lgxyc/zotero-citation-graph/actions/workflows/ci.yml/badge.svg"></a>
  <a href="https://github.com/lgxyc/zotero-citation-graph/releases"><img alt="Downloads" src="https://img.shields.io/github/downloads/lgxyc/zotero-citation-graph/total?color=087e8b"></a>
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-e89a26"></a>
</p>

**Zotero Citation Graph** turns Zotero’s Related Items into an interactive map. Pick a paper, see which authors connect different threads of research, and open the next PDF without leaving Zotero. The graph runs locally. You can use it without an AI account, a Python environment or a cloud service.

![Graph view of a sample library with papers, coauthors and reading markers](assets/sample-library.png)

> [!NOTE]
> **A connection is not proof of a citation.** Solid lines show Zotero relationships. Arrows run from earlier to later publication years. To find out who actually cited whom, check the bibliography or use [Link Paper](.agents/skills/link-paper/README.md).

## Quick start

1. **[Download the Zotero plugin (.xpi)](https://github.com/lgxyc/zotero-citation-graph/releases/download/v0.4.0/zotero-citation-graph-0.4.0.xpi)**. This is the only file you need for the graph.
2. In Zotero Desktop, open **Tools → Plugins → ⚙ → Install Plugin From File** and choose the XPI. If you have a build using the original author’s plugin ID, disable it before installing. Existing installations from this repository update in place.
3. Select a collection and click **文献图谱** beside the search box. To explore a smaller set, select several papers and open the graph from their context menu.

**Only seeing dots?** Select one paper, add another under **Related**, then click **刷新数据** in the graph. Both papers must be in the current view. The plugin controls are in Chinese. The [English guide](docs/guide.md) explains each control.

## Explore a research thread

The paper panel groups earlier and later related items as inferred references and citing papers. Same-year and undated links remain separate.

**Narrow the graph.** Each bar shows the paper count for its year. Click a year or enter a range, then check values to include or use the minus button to exclude them. Counts reflect filters in the other groups. Hover over a paper to preview its abstract and expand longer text. The paper panel also shows the abstract. Both views list Zotero tags separately from reading status. If the field is empty, both views use a note paragraph labeled “摘要:” or “Abstract:” and identify its source.

**Start with a paper.** Click a node to bring its neighbors into focus. The sidebar groups them by publication year and lets you open the PDF or locate the item in Zotero.

**Follow an author.** Turn on coauthors and select a name to isolate their papers across collections. Dashed lines show authorship. Matching uses names, so check the metadata when two people share a name.

**Replay the timeline.** Select **时间线** above the canvas and press **播放动画**. Papers appear in publication order. A connection appears when both papers are visible. Papers with missing years appear last.

![Timeline with Nova selected and its neighbors listed in the sidebar](assets/nova-timeline.png)

Both screenshots come from Zotero 10.0.11 with the same fictional library. Select Nova (2023) to see two earlier papers, two later papers and one from the same year. [Try the sample locally](#development).

### Set your own reading rules

Suppose your lab uses a `review` tag for papers to discuss on Friday. In **Settings → 文献图谱 → 阅读状态**, add a state called **Friday discussion**, choose a violet ring and require both the tag and membership in your reading group’s collection. Move the rule above **已读** so a paper you have already read still stands out.

Enable multiple matches to see overlapping reading states as segments of a ring. Save and refresh the graph. Rules change how papers look without editing your records. [Learn how priorities, fallback states and JSON sharing work](docs/guide.md).

## Research with an agent

The graph reads the links you already have. The optional tools below help you find new links and check the evidence behind them.

| What you want to do | Download | How it works |
| --- | --- | --- |
| Ask an agent about your library | [Zotero MCP Server](https://github.com/lgxyc/zotero-citation-graph/releases/download/v0.4.0/zotero-mcp-server-0.17.3.zip) | [Connect the server](.agents/mcp/zotero-mcp/README.md) to expose search, metadata, attachments and notes. |
| Teach an agent how to use those tools | [Zotero MCP Skill](https://github.com/lgxyc/zotero-citation-graph/releases/download/v0.4.0/zotero-mcp-0.4.0.zip) | [The skill](.agents/skills/zotero-mcp/README.md) guides item selection, source checks and authorized edits. |
| Find direct citations in local PDFs | [Link Paper Skill](https://github.com/lgxyc/zotero-citation-graph/releases/download/v0.4.0/link-paper-0.4.0.zip) | [Preview matches](.agents/skills/link-paper/README.md) before adding reciprocal Related Items links. |
| Check a scanned page, table or equation | [MinerU Skill](https://github.com/lgxyc/zotero-citation-graph/releases/download/v0.4.0/mineru-0.4.0.zip) | [Install MinerU separately](.agents/skills/mineru/README.md) to parse documents and return page or block references. |

<details>
<summary><strong>Connect Zotero MCP to your agent</strong></summary>

Enable the local API in Zotero’s advanced settings. With [uv](https://docs.astral.sh/uv/) installed, run this from the repository root.

```sh
uv tool install ./.agents/mcp/zotero-mcp
zotero-mcp --help
```

Merge this entry into your client’s MCP configuration. If the client cannot find the command, use its absolute path.

```json
{
  "mcpServers": {
    "zotero": {
      "command": "zotero-mcp",
      "args": ["serve"],
      "env": { "ZOTERO_LOCAL": "true", "ZOTERO_LOCAL_WRITE": "false" }
    }
  }
}
```

This example disables local writes. Your agent can still receive library content. After restarting the client, try asking it to find a paper by title and list the PDFs attached to its parent item.

</details>

<details>
<summary><strong>Install skills or preview citations without an MCP server</strong></summary>

Unzip each skill you want into your client’s skills directory and reload the client. Keep the whole folder, including `SKILL.md`. The Zotero MCP Skill needs a connected server. Link Paper and MinerU work separately.

For a preview with Link Paper, enable Zotero’s local API and install Python 3.10+ and Poppler. From the repository root, replace `ABCDEFGH` with a parent item key.

```sh
python3 -B .agents/skills/link-paper/scripts/link_paper.py --item ABCDEFGH
```

This reads other PDFs in the synced personal library to find incoming citations. Review the matches before authorizing any writes. Writing requires Zotero 10+. The evidence report keeps citation direction even though Zotero stores a reciprocal link.

</details>

## Development

Open `content/graph.html?dev#full` in a browser from a local checkout. It uses fictional papers and needs no Zotero connection. For a build, install Node.js 22, npm, Python 3.10+, zip and unzip.

```sh
npm ci
npm run verify
```

Packages are written to `build/`. See the [architecture](docs/ARCHITECTURE.md), [contributing guide](CONTRIBUTING.md) and [security policy](SECURITY.md).

## Roadmap

Areas open for discussion include an English plugin interface and showing verified citation direction alongside publication order. [Suggest a workflow](https://github.com/lgxyc/zotero-citation-graph/issues/new/choose) or [see what shipped](CHANGELOG.md).

Based on [Zotero Citation Graph](https://github.com/julianschelb/zotero-citation-graph).
