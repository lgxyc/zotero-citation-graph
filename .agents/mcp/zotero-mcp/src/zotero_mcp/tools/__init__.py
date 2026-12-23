"""Tool modules — importing this package registers all tools with the MCP app."""

from zotero_mcp.tools import (  # noqa: F401
    annotations,
    connectors,
    discovery,
    item_parent,
    local_auth,
    paper_lookup,
    read_pdf,
    retrieval,
    search,
    synthesis,
    write,
)

try:
    from zotero_mcp.tools import scite as scite  # noqa: F401
except ImportError:
    pass

from zotero_mcp import prompts as prompts  # noqa: F401,E402
from zotero_mcp import resources as resources  # noqa: F401,E402
