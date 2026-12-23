# Zotero MCP server and CLI

This standalone source distribution adapts [54yyyu/zotero-mcp](https://github.com/54yyyu/zotero-mcp) 0.17.3 and retains the MIT server and CLI. It includes exact paper lookup and local PDF metadata improvements. It excludes the separate Zotero Agent chat plugin, private archive conventions, workspace import, audit and reading synchronization. The citation graph plugin works independently.

## Install

Use Python 3.10 or later. From this directory, install the local source into a dedicated environment.

```sh
python3 -m venv .venv
.venv/bin/python -m pip install .
.venv/bin/zotero-mcp --help
.venv/bin/zotero-cli --help
```

On Windows, use the executables in `.venv\Scripts`. Install from this directory again to update this edition. Installing the upstream PyPI release instead may replace the additional tools.

## Connect an agent

Open Zotero Desktop and enable its local API under Settings → Advanced. Configure the MCP client to launch the absolute path of the installed `zotero-mcp` executable with argument `serve` and environment variable `ZOTERO_LOCAL=true`. This starts a stdio server. Set `ZOTERO_LOCAL_WRITE=false` for read-only local access and leave cloud credentials unset. Only grant write access for an intended edit after checking the target library and items.

Call `zotero_lookup_paper` with a DOI, complete title, `key:XXXXXXXX` or `citekey:Name2024`. It searches the selected library and reports `matched`, `ambiguous` or `not_found`. It normalizes case, Unicode and whitespace in titles. Resolve ambiguous results before editing anything. PDF text, bibliographic data and notes can become visible to your agent. Choose an appropriate client and review its data handling before connecting a private library.

The server can run without the citation graph, Agent Skills or semantic indexing. See [LICENSE](LICENSE) for redistribution terms.
