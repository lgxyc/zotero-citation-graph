# Zotero MCP server and CLI

This standalone source distribution adapts [54yyyu/zotero-mcp](https://github.com/54yyyu/zotero-mcp) 0.17.3 and retains the MIT server and CLI. It includes exact paper lookup and local PDF metadata improvements.

## Install

Use Python 3.10 or later. From this directory, install the local source into a dedicated environment.

```sh
python3 -m venv .venv
.venv/bin/python -m pip install .
.venv/bin/zotero-mcp --help
.venv/bin/zotero-cli --help
```

On Windows, use the executables in `.venv\Scripts`.

## Connect an agent

Enable the local API in Zotero Desktop under Settings → Advanced. Configure the MCP client to launch the installed `zotero-mcp` executable with argument `serve` and environment variable `ZOTERO_LOCAL=true`. For read-only local access, set `ZOTERO_LOCAL_WRITE=false` and use local credentials only.

## Look up a paper

Pass a DOI, complete title, `key:XXXXXXXX` or `citekey:Name2024` to `zotero_lookup_paper`. Title matching normalizes Unicode, case and whitespace. Each candidate includes the item key, title, DOI, tags and matching fields. Pass the parent key to `zotero_get_item_children` to list attachments and notes.

See [LICENSE](LICENSE) for redistribution terms.

Set `ZOTERO_LOCAL_PORT` to the local API port (default `23119`). Saved local authorizations are scoped to that port. A different port requires its own authorization.
