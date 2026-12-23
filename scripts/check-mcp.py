"""Verify the installed distribution through its public stdio interface."""

import asyncio
import sys
from tempfile import TemporaryDirectory

from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client


async def check():
    with TemporaryDirectory() as home:
        server = StdioServerParameters(
            command=sys.executable,
            args=["-m", "zotero_mcp", "serve"],
            cwd=home,
            env={"HOME": home, "ZOTERO_LOCAL": "true", "ZOTERO_LOCAL_WRITE": "false"},
        )
        async with stdio_client(server) as streams, ClientSession(*streams) as client:
            await client.initialize()
            tools = {tool.name for tool in (await client.list_tools()).tools}
            required = {"zotero_lookup_paper", "zotero_search_items", "zotero_get_item_metadata", "zotero_get_item_children"}
            if required - tools:
                raise RuntimeError(f"Missing tools: {required - tools}")
            print(f"Zotero MCP advertised {len(tools)} tools over stdio")


if __name__ == "__main__":
    asyncio.run(asyncio.wait_for(check(), timeout=60))
