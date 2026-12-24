# Zotero MCP library assistant

Copy this directory as `zotero-mcp/` into your agent's skills directory, keeping [SKILL.md](SKILL.md) beside this guide. Reload the agent. The skill provides instructions for a connected MCP client. It runs independently of the graph plugin, MinerU and link-paper.

## Connect a local library

If your client already exposes Zotero tools, skip installation. Otherwise use uv with Python 3.10 or later. From the root of the complete project checkout, install the companion server with `uv tool install ./.agents/mcp/zotero-mcp`. If you only have this skill, the separate [upstream server](https://github.com/54yyyu/zotero-mcp) provides the general tools. Install one server only. The upstream command is

```sh
uv tool install zotero-mcp-server
```

In Zotero 7 or later, open **Settings → Advanced** and allow other applications on the computer to communicate with Zotero. Keep Zotero running. For clients that use an MCP servers JSON file, merge this entry into the existing configuration.

```json
{
  "mcpServers": {
    "zotero": {
      "command": "zotero-mcp",
      "env": { "ZOTERO_LOCAL": "true" }
    }
  }
}
```

Restart the client. Ask it to search for part of a known title and return the parent item key, publication year and attachment names without editing anything. Check the result against Zotero. Local library access still exposes returned content to your agent. Choose a client appropriate for your documents.

## Optional operations

Available tools vary by server version and enabled groups. The optional `relations` group exposes existing links. For writes, review the server's [configuration guide](https://github.com/54yyyu/zotero-mcp/blob/main/docs/configuration.md) and grant only the access you need. Reading does not require write permission.

This package contains instructions only. The server and its dependencies are installed separately.
