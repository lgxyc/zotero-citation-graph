<p align="center">
  <img src="assets/citation-graph.svg" width="100%" alt="Zotero Research Workspace">
</p>

<h1 align="center">Zotero Research Workspace</h1>

<p align="center">Explore related papers, follow authors and see how a research topic develops over time in Zotero.</p>

<p align="center">
  <a href="manifest.json"><img alt="Zotero 7 to 10" src="https://img.shields.io/badge/Zotero-7–10-cc2936?logo=zotero&amp;logoColor=white"></a>
  <a href="https://github.com/lgxyc/zotero-research-workspace/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/lgxyc/zotero-research-workspace/actions/workflows/ci.yml/badge.svg"></a>
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-e89a26"></a>
</p>

<p align="center">
  <a href="README.zh-CN.md">简体中文</a> ·
  <a href="#quick-start">Quick Start</a> ·
  <a href="#explore-your-library">Explore Your Library</a> ·
  <a href="#work-with-an-agent">Agent Setup</a> ·
  <a href="docs/guide.md">User Guide</a>
</p>

Zotero Research Workspace turns the **Related** links in your Zotero library into an interactive graph. Start with a paper, trace its connections across years and open the next PDF directly from the graph. The plugin runs locally. The project also includes optional tools for finding citations in PDFs and searching your library with an agent.

![A Zotero collection with paper connections, coauthors and reading status rings](assets/sample-library.png)

## Quick Start

[Download the v0.5.0 plugin](https://github.com/lgxyc/zotero-research-workspace/releases/download/v0.5.0/zotero-research-workspace-0.5.0.xpi) and select it in **Tools → Plugins → ⚙ → Install Plugin From File**. To build from source, follow the steps below.

### 1. Get the project

[Download the complete project as a ZIP](https://github.com/lgxyc/zotero-research-workspace/archive/refs/heads/main.zip) and extract it. Open a terminal in the extracted folder containing `package.json`. Keep the hidden `.agents` directory in place. The build uses it to package the included tools.

### 2. Build and install the plugin

You’ll need Zotero Desktop 7–10, Node.js 22 with npm, and the `zip` and `unzip` commands. From the project folder, run

```sh
npm run build
```

In Zotero, go to **Tools → Plugins → ⚙ → Install Plugin From File**. Open the project’s `build` folder and select `zotero-research-workspace-<version>.xpi`. That completes the installation for the graph.

If you use the original author’s plugin, disable it first. Earlier versions from this repository update in place.

### 3. Open your first graph

1. Choose two papers in the same collection. Select the first paper and add the second under **Related** in Zotero’s item pane.
2. Open the collection and click **文献图谱** beside the search box. You should see a solid line between the two papers. If the graph was already open, click **刷新** (Refresh).
3. Click either paper to see its neighbors. Choose **PDF** to read an attachment or **定位** (Locate) to return to the item in Zotero.

The plugin controls are in Chinese. The [English user guide](docs/guide.md) explains each control.

A solid line connects two visible papers linked through Zotero’s **Related** field. Arrows show publication order, pointing from the earlier paper to the later one. Papers with the same year or a missing year share a line without an arrow.

## Explore Your Library

### Follow a research topic over time

Select a group of papers in Zotero and open **文献图谱** from the context menu. Choose **时间线** (Timeline) and press **播放** (Play). Papers appear in publication order, with undated papers last. Each connection appears when both endpoints are visible.

![Nova selected in the timeline with related papers grouped by year](assets/nova-timeline.png)

In this sample library, Nova (2023) connects to two earlier papers, two later papers and one from the same year. The sidebar groups them under **参考文献**, **引用本文** and **其他**, respectively. Both the item pane and the graph list earlier and later papers newest first. Reading badges show the configured icon and name without a color dot. Click a neighbor to continue exploring, or click a year in the histogram to narrow the view.

In Zotero’s item pane, hover over a related paper to preview it. The venue abbreviation, year, paper number and controls share one row. Hover over the abbreviation to see the full name. Move the pointer onto the card to open the PDF, locate the item in Zotero, or expand and collapse abstracts. Click × to close the preview.

### Find an author’s papers

Turn on coauthors and select a name to see that author’s papers in the current graph. Dashed lines connect authors to papers. Names are matched as written, so check the item metadata when two researchers share a name.

### Track your reading

In **Settings → 文献工作台 → 阅读状态**, create rules that color the rings around papers. For example, give papers in your reading group’s collection a violet ring if they also carry the `review` tag. Move the rule above **已读** (Read) to give it priority, or enable multiple matches to display both states as ring segments. Save and refresh the graph. The rules control how the graph displays reading status.

## Work with an Agent

The extracted project contains the [Zotero MCP server](.agents/mcp/zotero-mcp/README.md) and three skills in `toolkit/.agents/skills/`. Open the `toolkit/` folder in an agent client that discovers repository skills, or copy the desired skill folders into your client’s skills directory and reload it. Keep each folder’s `SKILL.md` and supporting files together.

### Find citations in your PDFs

Ask the agent to use [Link Paper](toolkit/.agents/skills/link-paper/README.md) to check a paper against your library.

> Preview papers in the library that cite the selected paper. List the matching references and flag ambiguous matches.

For a preview with Link Paper, enable Zotero’s local API and install Python 3.10+ and Poppler. From the repository root, replace `ABCDEFGH` with a parent item key.

```sh
python3 -B toolkit/.agents/skills/link-paper/scripts/link_paper.py --item ABCDEFGH
```

This reads other PDFs in the synced personal library to find incoming citations. Review the matches before authorizing any writes. Writing requires Zotero 10+. The evidence report keeps citation direction even though Zotero stores a reciprocal link.

Refresh the graph after adding approved links. To inspect a scanned page, equation or table, follow the [MinerU setup guide](toolkit/.agents/skills/mineru/README.md) for the required parser.

### Search Zotero through MCP

The [Zotero MCP skill](toolkit/.agents/skills/zotero-mcp/README.md) helps an agent select items and check sources through the server.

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

The server built from this source accepts `ZOTERO_LOCAL_PORT` for the Zotero local API. The default is `23119`. Saved local authorizations are separate for each port.

This example disables local writes. Your agent can still receive library content. After restarting the client, try asking it to find a paper by title and list the PDFs attached to its parent item.

## Development

Both screenshots use fictional records in Zotero 10.0.11. To explore the sample without connecting to Zotero, open `content/graph.html` in a browser and append `?dev#full` to the address.

For the full verification suite, add Python 3.10+ to the build prerequisites and run

```sh
npm ci
npm run verify
```

Previews and offline regression checks use fictional records. When requested, an independent subagent who did not implement the change runs the [pinned-paper checks](CONTRIBUTING.md#real-paper-checks). An installation request includes foreground checks on the current macOS desktop and a normal Zotero restart after the checks pass. The verifier announces desktop use before starting. `npm run test:real` verifies SHA-256 digests on every run and imports cached copies of Attention Is All You Need v7 and BERT v2 through the Zotero UI in disposable profiles. The shared-author check also imports the fixed Tensor2Tensor metadata without a PDF. Live chat and figure questions use the signed-in Codex account and consume quota.

See the [contributing guide](CONTRIBUTING.md), [architecture notes](docs/ARCHITECTURE.md), [security policy](SECURITY.md) and [changelog](CHANGELOG.md).

## License and Acknowledgments

Released under the [MIT License](LICENSE). Based on [Zotero Citation Graph](https://github.com/julianschelb/zotero-citation-graph). See [third-party notices](THIRD_PARTY_NOTICES.md) for attribution.

## Ask Codex in Zotero

Install a Codex CLI version that supports isolated tools and sign in with ChatGPT using `codex login`. Select a paper in the library or graph, or open a PDF. Click **ChatGPT** in the right navigation rail to open the conversation. Click it again to restore the item details. The **Codex** button in graph details opens the same panel. To include a passage, select it in the reader and click **询问 Codex**. The graph uses the first available local PDF. The reader uses the open attachment.

Press Enter to send or Shift + Enter for a new line. Choose a model and reasoning effort in settings. Codex can search each attached PDF and read any page. It can return to the paper for more evidence during the same answer. Specify a reading range in your question, for example “Use only pages 8 to 10 of the second PDF.” Models with image support can inspect a page image, including figures and scans. Scans need OCR for text search. Click a citation such as `[p. 3]` to open the third physical PDF page. When the quoted passage occurs once on that page, the reader scrolls to it and highlights the text for about three seconds without adding an annotation. Older page-only citations and ambiguous or missing matches open the page without highlighting.

In the PDF reader, click **框选截图** beside the input and drag across a figure or equation on one page. Press Esc to cancel. Captures include the PDF page number. You can also paste images into the input. Click a thumbnail to enlarge it or × to remove it before sending. Each message accepts up to four images totaling 8 MiB. Models with image support can read screenshots of scanned pages without OCR.

Select passages from the PDF or main answers, including formulas. Add an optional comment and click ✓ for each passage. Click its number to return to the source, expand its text to preview it, use the pencil to edit the comment or click × to remove it. Send the passages together with an overall question. The toolbar above the input shows the current model. Click its name to change the model or reasoning effort.

Edit a suggested question or reuse a previous one before sending it. Click the down arrow to return to the latest message. Open history at the top to switch or rename conversations for the current attachment. Questions are saved on send. Closing the sidebar or stopping generation keeps the partial answer and marks it as interrupted. Each conversation remembers the last model and reasoning effort used. Copy an answer as Markdown with the button below it. Zotero stores indexes and conversations, including drafts and images, as plain text under `citation-graph-index` and `citation-graph-chat` in the profile. Sending a question submits the title, question, current images, selection, the content Codex requests from the selected sources and recent messages and a summary of older turns to the cloud model through your local Codex login. This uses your account quota. The plugin does not read your ChatGPT web conversations.

Type `@` to search the same library or use **+** to add related papers or a collection. Shift-click graph nodes to compare papers. Codex can consult the available abstracts for papers without a local PDF. Ask for annotations or the local MinerU cache when you need them.

Type `/` to insert a prompt into the draft. Review or edit the text before sending. The menu lets you add, edit and delete any template, including built-in prompts, and restore defaults. Changes survive plugin upgrades. Only the text of a prompt guides the model. Its name does not select a reading strategy. Expand sources for excerpts, hover over citations to preview quotes, or click `[S2 p. 3]` for page three of the second source in that answer. Click a capture’s page number to revisit the region. Click **引用** below a previous image to add it to the current draft. New questions send only the images shown in the composer.

Detach the chat and pin its window above other windows. Search, pin or delete conversations in history. Drafts save automatically. Edits, retries and branches preserve the original conversation. Summarizing older turns uses additional model calls and keeps the full local transcript. Use the note button to save an answer or selected passage as a child note on the primary paper.
