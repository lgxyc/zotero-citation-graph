"""Verify the installed distribution through its public stdio interface."""

import asyncio
import re
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client


def check_lookup():
    from zotero_mcp.tools.paper_lookup import match_items

    data = {"title": "Rain on Imaginary Islands", "DOI": "10.1000/example", "citationKey": "Reed2024"}
    items = [{"key": "ABCDEFGH", "data": data}]
    for query, field in (("rain  on imaginary islands", "title"), ("10.1000/example", "doi"),
                         ("citekey:Reed2024", "citation_key"), ("key:ABCDEFGH", "item_key")):
        result = match_items(items, query)
        if result["status"] != "matched" or result["candidates"][0]["matched_by"] != [field]:
            raise RuntimeError(f"Lookup failed for {field}")
    if match_items(items, "Imaginary Islands")["status"] != "not_found":
        raise RuntimeError("Partial title matched as an exact title")


async def check():
    with TemporaryDirectory() as home:
        server = StdioServerParameters(
            command=sys.executable,
            args=["-m", "zotero_mcp", "serve"],
            cwd=home,
            env={"HOME": home, "ZOTERO_LOCAL": "true", "ZOTERO_NO_CLAUDE": "true", "ZOTERO_MCP_SCHEMA_REFRESH": "0"},
        )
        async with stdio_client(server) as streams, ClientSession(*streams) as client:
            await client.initialize()
            tools = {tool.name for tool in (await client.list_tools()).tools}
            required = {"zotero_lookup_paper", "zotero_search_items", "zotero_get_item_metadata", "zotero_get_item_children"}
            skill = Path(__file__).resolve().parents[1] / "toolkit/.agents/skills/zotero-mcp/SKILL.md"
            required.update(re.findall(r"\bzotero_[a-z_]+", skill.read_text(encoding="utf-8")))
            if required - tools:
                raise RuntimeError(f"Missing tools: {required - tools}")
            print(f"Zotero MCP advertised {len(tools)} tools over stdio")


if __name__ == "__main__":
    check_lookup()
    asyncio.run(asyncio.wait_for(check(), timeout=60))
