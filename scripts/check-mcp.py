"""Verify the installed distribution through its public stdio interface."""

import argparse
import asyncio
import json
import os
import re
import subprocess
import sys
from functools import partial
from unittest.mock import patch
from pathlib import Path
from tempfile import TemporaryDirectory, gettempdir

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

    repeated = [
        {"key": "ABCDEFGH", "data": {"title": "ABCDEFGH"}},
        {"key": "ABCDEFGH", "data": {"title": "Zulu", "extra": "Citation Key: ABCDEFGH"}},
        {"key": "JKLMNPQR", "data": {"title": "abcdefgh"}},
    ]
    result = match_items(repeated, "ABCDEFGH")
    if result["status"] != "ambiguous" or [
        (item["title"], item["matched_by"]) for item in result["candidates"]
    ] != [("abcdefgh", ["title"]), ("Zulu", ["citation_key", "item_key", "title"])]:
        raise RuntimeError("Lookup lost matching evidence or candidate ordering")
    if match_items(repeated, "KEY: ABCDEFGH")["candidates"][0]["title"] != "Zulu":
        raise RuntimeError("Explicit key did not select the last matching record")
    for query in ("key:", "key:NOTFOUND", "citekey:"):
        if match_items(repeated, query)["status"] != "not_found":
            raise RuntimeError(f"Unexpected match for {query}")


def check_ports():
    from zotero_mcp import client

    with TemporaryDirectory() as home, patch.object(client, "ZOTERO_MCP_CONFIG_PATH", Path(home) / "config.json"), \
            patch.dict(os.environ, {"ZOTERO_LOCAL": "true", "ZOTERO_LOCAL_PORT": ""}):
        os.environ.pop(client.LOCAL_API_KEY_ENV, None)
        assert client.get_zotero_client().endpoint == "http://127.0.0.1:23119/api"
        assert client.store_local_write_credentials("default", "first", True)
        os.environ["ZOTERO_LOCAL_PORT"] = "55343"
        assert client.get_zotero_client().endpoint == "http://127.0.0.1:55343/api"
        assert client.get_local_write_credentials() == (None, None, None)
        assert not client.clear_local_write_credentials()
        assert client.store_local_write_credentials("another", "second", True)
        assert client.clear_local_write_credentials()
        os.environ.pop("ZOTERO_LOCAL_PORT")
        assert client.get_local_write_credentials() == ("default", "first", "config")
        assert client.clear_local_write_credentials()
        for port in ("0", "-1", "65536", "23119@other", "1234/abc"):
            os.environ["ZOTERO_LOCAL_PORT"] = port
            try:
                client.get_zotero_client()
            except ValueError:
                continue
            raise RuntimeError("Invalid local port accepted")


async def invoke(client, name, **args):
    response = await client.call_tool("zotero_" + name, args)
    if response.model_dump(by_alias=True)["isError"]:
        raise RuntimeError(f"MCP failed: {name}: {response.content}")
    return response.content[0].text


async def check_live(client, keys):
    paper = json.loads(Path(__file__).with_name("zotero").joinpath("papers.json").read_text())["1706.03762v7"]
    key = keys["itemKey"]

    call = partial(invoke, client)
    for query, field in ((paper["title"], "title"), (paper["DOI"], "doi"), ("key:" + key, "item_key")):
        lookup = json.loads(await call("lookup_paper", query=query))
        if lookup["status"] != "matched" or len(lookup["candidates"]) != 1:
            raise RuntimeError(f"Expected one exact match by {field}")
        candidate = lookup["candidates"][0]
        if candidate["item_key"] != key or candidate["matched_by"] != [field]:
            raise RuntimeError(f"Unexpected matched paper or evidence for {field}")
    search = await call("search_items", query="Vaswani")
    if paper["title"] not in search or key not in search:
        raise RuntimeError("Author search did not return the imported paper")
    item = json.loads(await call("get_item_metadata", item_key=key, format="json"))
    if item["key"] != key or any(item["data"][field] != paper[field] for field in ("title", "DOI", "date")):
        raise RuntimeError("Incorrect metadata for the imported paper")
    children = await call("get_item_children", item_key=key)
    if keys["pdfKey"] not in children or "application/pdf" not in children:
        raise RuntimeError("Imported PDF missing from child items")
    citation = item["data"].get("citationKey")
    if not citation:
        extra = re.search(r"^Citation Key:\s*(.+)$", item["data"].get("extra", ""), re.MULTILINE)
        citation = extra[1] if extra else None
    citekey = citation or "paper" + paper["date"]
    result = json.loads(await call("lookup_paper", query="citekey:" + citekey))
    match = await call("search_by_citation_key", citekey=citekey)
    if citation:
        if result["status"] != "matched" or result["candidates"][0]["matched_by"] != ["citation_key"] or key not in match:
            raise RuntimeError("Citation key lookup did not match the imported paper")
    elif result["status"] != "not_found" or "No item found with citation key" not in match:
        raise RuntimeError("Missing citation key unexpectedly matched")
    print(f"PASS MCP citation key: {citekey} {result['status']}")
    for query in (paper["title"][:-5], "key:" + keys["pdfKey"][:-1], "citekey:" + citekey.upper() + "X"):
        if json.loads(await call("lookup_paper", query=query))["status"] != "not_found":
            raise RuntimeError("Unexpected partial identity match")
    if "No tags found" not in await call("get_tags") or "No collections found" not in await call("get_collections"):
        raise RuntimeError("Expected an untagged library without collections")
    if "No notes found" not in await call("get_notes", item_key=key):
        raise RuntimeError("Expected no child notes")
    if json.loads(await call("get_annotations", item_key=key, format="json")) != []:
        raise RuntimeError("Expected no annotations")
    print("PASS MCP empty tags, collections, child notes and annotations")
    denied = await call("update_item", item_key=key, add_tags=["research-workspace-e2e"])
    note = await call("manage_note", action="create", item_key=key, note_text=paper["DOI"])
    for response, method in ((denied, "PATCH"), (note, "POST")):
        if not all(part in response for part in ("Code: 428", "Method: " + method, "Zotero-Server-ID not provided")):
            raise RuntimeError(f"Expected {method} rejected for missing Zotero server ID")
    if json.loads(await call("get_item_metadata", item_key=key, format="json"))["data"] != item["data"]:
        raise RuntimeError("Rejected update changed the item")
    if await call("get_item_children", item_key=key) != children:
        raise RuntimeError("Rejected note creation changed child items")
    print("PASS MCP tag update and note creation rejected (428, no server ID), item and children unchanged")
    print(f"PASS MCP stdio: title, DOI, key, author search, metadata, PDF child for {key}")


async def check_single_write(client, key, home):
    call = partial(invoke, client)
    before = await call("write_capabilities")
    conditions = ("Running Zotero supports local writes: yes", "Local API key: none", "Web API credentials: not set")
    if not all(value in before for value in conditions):
        raise RuntimeError("Expected a local Zotero 10 library without credentials")
    grant = await call("authorize_local_writes", app_name="Zotero MCP isolated", timeout=35)
    if "SINGLE write" not in grant or "SINGLE USE" not in await call("write_capabilities"):
        raise RuntimeError("Expected a single-use local authorization")
    title = "Multi-head attention"
    result = await call("manage_note", action="create", item_key=key, note_title=title,
                        note_text="The Transformer uses multiple attention heads to attend to information "
                                  "from different representation subspaces.", tags=["Self-attention"])
    if "Successfully created note" not in result:
        raise RuntimeError("Local API rejected the child note")
    if title not in await call("get_notes", item_key=key) or "Self-attention" not in await call("get_tags"):
        raise RuntimeError("Missing note or tag after local write")
    config = Path(home) / ".config/zotero-mcp/config.json"
    if config.exists() and any(section.startswith("local_api") for section in json.loads(config.read_text())):
        raise RuntimeError("Single-use authorization persisted")
    print("PASS MCP single-use authorization and tagged child note readback")


async def check(live=None, single_write=False):
    with TemporaryDirectory() as home:
        command = [sys.executable, "-m", "zotero_mcp", "serve"]
        env = {"HOME": home, "ZOTERO_LOCAL": "true", "ZOTERO_NO_CLAUDE": "true", "ZOTERO_MCP_SCHEMA_REFRESH": "0"}
        if live:
            ready = Path(live[1]).resolve(strict=True)
            database = ready.with_name("zotero.sqlite").resolve(strict=True)
            if (not ready.is_relative_to(Path(gettempdir()).resolve()) or ready.parts[-3:] != ("graph", "data", "mcp-ready.json")
                    or database.parent != ready.parent):
                raise ValueError("Expected disposable Zotero graph profile")
            port = int(live[0])
            if not 49152 <= port <= 65535:
                raise ValueError("Expected an ephemeral Zotero port")
            # Exercise the server-ID requirement independently of local authorization.
            policy = f'(version 1) (allow default) (deny network*) (allow network-outbound (remote ip "localhost:{port}"))'
            sandbox = ["/usr/bin/sandbox-exec", "-p", policy]
            command = [*sandbox, *command]
            env.update(NO_PROXY="127.0.0.1", ZOTERO_LOCAL="false", ZOTERO_BACKEND="api", ZOTERO_LIBRARY_ID="0",
                       ZOTERO_API_KEY="unused", ZOTERO_API_URL=f"http://127.0.0.1:{port}/api")
        server = StdioServerParameters(command=command[0], args=command[1:], cwd=home, env=env)
        async with stdio_client(server) as streams, ClientSession(*streams) as client:
            await client.initialize()
            tools = {tool.name for tool in (await client.list_tools()).tools}
            required = {"zotero_lookup_paper", "zotero_search_items", "zotero_get_item_metadata", "zotero_get_item_children"}
            skill = Path(__file__).resolve().parents[1] / "toolkit/.agents/skills/zotero-mcp/SKILL.md"
            required.update(re.findall(r"\bzotero_[a-z_]+", skill.read_text(encoding="utf-8")))
            if required - tools:
                raise RuntimeError(f"Missing tools: {required - tools}")
            print(f"Zotero MCP advertised {len(tools)} tools over stdio")
            if live:
                keys = json.loads(ready.read_text())
                await check_live(client, keys)
        if live:
            env = dict(HOME=home, NO_PROXY="127.0.0.1", ZOTERO_LOCAL="true", ZOTERO_LOCAL_PORT=str(port),
                       ZOTERO_BACKEND="api", ZOTERO_LOCAL_WRITE="false", ZOTERO_DB_PATH=str(database),
                       ZOTERO_NO_CLAUDE="true", ZOTERO_MCP_SCHEMA_REFRESH="0")
            if single_write:
                env["ZOTERO_LOCAL_WRITE"] = "true"
            local_api = StdioServerParameters(command=command[0], args=command[1:], cwd=home, env=env)
            async with stdio_client(local_api) as streams, ClientSession(*streams) as reader:
                await reader.initialize()
                caps = await invoke(reader, "write_capabilities")
                if "Running Zotero supports local writes: yes" not in caps or "**Mode:** none" not in caps:
                    raise RuntimeError("Unexpected write capabilities for isolated read-only API")
                bib = await invoke(reader, "export_bibliography", item_keys=[keys["itemKey"]], export_format="bibtex")
                if "Vaswani" not in bib or "Attention Is All You Need" not in bib.replace("{", "").replace("}", ""):
                    raise RuntimeError("Missing title or author in BibTeX export")
                print("PASS local API port, write capabilities and BibTeX export")
                if single_write:
                    await check_single_write(reader, keys["itemKey"], home)
            # Use the public read-only local backend for PDF extraction, with no network access.
            local = StdioServerParameters(
                command="/usr/bin/sandbox-exec",
                args=["-p", "(version 1) (allow default) (deny network*)", sys.executable, "-m", "zotero_mcp", "serve"],
                cwd=home,
                env={"HOME": home, "ZOTERO_LOCAL": "true", "ZOTERO_BACKEND": "sqlite", "ZOTERO_STRICT_SQLITE": "1",
                     "ZOTERO_DB_PATH": str(database),
                     "ZOTERO_NO_CLAUDE": "true", "ZOTERO_MCP_SCHEMA_REFRESH": "0"},
            )
            async with stdio_client(local) as streams, ClientSession(*streams) as reader:
                await reader.initialize()
                text = await invoke(reader, "get_item_fulltext", item_key=keys["itemKey"])
                page = await invoke(reader, "read_pdf_pages", item_key=keys["pdfKey"], start_page=4)
                if "The dominant sequence transduction models" not in " ".join(text.split()):
                    raise RuntimeError("Missing abstract in MCP full text")
                if "## Page 4" not in page or "We compute the dot products" not in " ".join(page.split()):
                    raise RuntimeError("Missing page 4 equation text")
                print("PASS MCP local full text and PDF page 4")
            cli = Path(sys.executable).with_name("zotero-cli")
            result = subprocess.run([*sandbox, cli, "search", "Vaswani"], check=True, cwd=home, env=env,
                                    stdout=subprocess.PIPE, text=True, timeout=10)
            key = keys["itemKey"]
            if key not in result.stdout:
                raise RuntimeError("zotero-cli author search did not return the imported paper")
            print(f"PASS zotero-cli search Vaswani: {key}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--live", nargs=2, metavar=("PORT", "READY_JSON"))
    parser.add_argument("--single-write", action="store_true")
    args = parser.parse_args()
    if not args.live:
        check_ports()
        check_lookup()
    asyncio.run(asyncio.wait_for(check(args.live, args.single_write), timeout=100 if args.single_write else 60))
