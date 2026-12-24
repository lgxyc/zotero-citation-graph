"""Exact, read-only lookup for papers already present in Zotero."""

from __future__ import annotations

import os
import re
import unicodedata
from collections import defaultdict

from zotero_mcp import client as _client
from zotero_mcp import library as _library
from zotero_mcp._app import mcp
from zotero_mcp._context import Context, ToolError
from zotero_mcp.client import with_zotero_api_lock
from zotero_mcp.identifiers import normalize_doi
from zotero_mcp.tools import _helpers

_ITEM_KEY = re.compile(r"^[A-Z0-9]{8}$")


def normalize_paper_title(title: str) -> str:
    return " ".join(unicodedata.normalize("NFKC", title or "").casefold().split())


def _citation_key_matches(data: dict, query: str) -> bool:
    return data.get("citationKey") == query or _helpers._extra_has_citekey(
        data.get("extra", ""), query
    )


def _candidate(item: dict, matched_by: list[str]) -> dict:
    data = item.get("data", {})
    key = item.get("key", "")
    tags = sorted(
        {
            tag.get("tag", "")
            for tag in data.get("tags", [])
            if isinstance(tag, dict) and tag.get("tag")
        }
    )
    return {
        "item_key": key,
        "title": data.get("title", ""),
        "doi": data.get("DOI"),
        "tags": tags,
        "matched_by": sorted(matched_by),
        "zotero_uri": data.get("uri"),
        "children_hint": f"Inspect child notes with zotero_get_item_children(item_key='{key}').",
    }


@mcp.tool(
    name="zotero_lookup_paper",
    description=(
        "Find an existing Zotero paper by exact DOI, item key, "
        "BetterBibTeX citation key, or complete title. Title matching "
        "does not use fuzzy or semantic matching. Searches the full currently "
        "selected Zotero library with no result cap and returns matched, "
        "not_found, or ambiguous plus candidate evidence. Read-only. "
        "Use `key:XXXXXXXX` or `citekey:Name2024` to state an identifier type."
    ),
)
@with_zotero_api_lock
def lookup_paper(query: str, *, ctx: Context) -> dict:
    """Return every exact identity match from the active Zotero library."""
    query = str(query or "").strip()
    if not query:
        raise ToolError("query cannot be empty")

    try:
        items = _library.get_library_backend().all_items()
    except Exception as exc:
        ctx.error(f"Zotero paper lookup failed: {exc}")
        raise ToolError(f"Zotero paper lookup failed: {exc}") from exc

    return match_items(items, query)


def match_items(items: list[dict], query: str) -> dict:
    """Match a supplied snapshot of the active library by exact identifiers or title."""
    evidence: dict[str, set[str]] = defaultdict(set)
    by_key = {item.get("key"): item for item in items if item.get("key")}
    doi = normalize_doi(query)
    explicit_key = query[4:].strip() if query.lower().startswith("key:") else None
    explicit_citekey = query.split(":", 1)[1].strip() if query.lower().startswith("citekey:") else None

    if doi:
        for item in items:
            item_doi = normalize_doi(item.get("data", {}).get("DOI", ""))
            if item_doi and item_doi.casefold() == doi.casefold():
                evidence[item["key"]].add("doi")
    elif explicit_key is not None:
        if explicit_key in by_key:
            evidence[explicit_key].add("item_key")
    elif explicit_citekey is not None:
        if explicit_citekey:
            for item in items:
                if _citation_key_matches(item.get("data", {}), explicit_citekey):
                    evidence[item["key"]].add("citation_key")
    else:
        title_key = normalize_paper_title(query)
        key_syntax = _ITEM_KEY.fullmatch(query) is not None
        for item in items:
            key = item.get("key")
            data = item.get("data", {})
            if key_syntax and key == query:
                evidence[key].add("item_key")
            if title_key and normalize_paper_title(data.get("title", "")) == title_key:
                evidence[key].add("title")
            if _citation_key_matches(data, query):
                evidence[key].add("citation_key")

    candidates = [
        _candidate(by_key[key], sorted(matches))
        for key, matches in evidence.items()
        if key in by_key
    ]
    candidates.sort(key=lambda candidate: (candidate["title"].casefold(), candidate["item_key"]))
    active = _client.get_active_library()
    library_id = active.get("library_id") or os.environ.get("ZOTERO_LIBRARY_ID")
    library_type = active.get("library_type") or os.environ.get("ZOTERO_LIBRARY_TYPE", "user")
    if not library_id and os.environ.get("ZOTERO_LOCAL", "").lower() in {"true", "yes", "1"}:
        library_id = "0"
    scope = {
        "library_type": library_type,
        "library_id": library_id,
        "group_id": _client.get_active_group_id(),
        "description": "currently selected Zotero library",
    }
    return {
        "status": "not_found" if not candidates else "matched" if len(candidates) == 1 else "ambiguous",
        "query": query,
        "scope": scope,
        "candidates": candidates,
    }
