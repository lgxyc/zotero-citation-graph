"""
Zotero client wrapper for MCP server.
"""

import contextvars
import functools
import json
import logging
import os
import re
import shutil
import sys
import threading
import time
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from types import ModuleType
from typing import Any

import httpx
from dotenv import load_dotenv
from pyzotero import zotero

from zotero_mcp import schema
from zotero_mcp.extract import (
    categorize_attachment,
    extract_file,
    normalize_attachment_priority,
    pick_by_priority,
)
from zotero_mcp.utils import (
    _paginate,
    format_creators,
    html_to_text,
    is_local_mode,
    item_display_date,
    item_display_title,
    redact_signed_attachment_url,
)
from zotero_mcp.webdav import (
    WebDAVNotConfiguredError,
    download_attachment_from_webdav,
)

logger = logging.getLogger(__name__)

load_dotenv()

from zotero_mcp import strict_sqlite as _strict_sqlite  # noqa: E402

_strict_sqlite.activate_if_requested()

_zotero_api_lock = threading.RLock()

_DEFAULT_LOCK_TIMEOUT = 45.0


def _lock_timeout() -> float:
    raw = os.getenv("ZOTERO_MCP_LOCK_TIMEOUT", "").strip()
    if not raw:
        return _DEFAULT_LOCK_TIMEOUT
    try:
        return float(raw)
    except ValueError:
        return _DEFAULT_LOCK_TIMEOUT


class ZoteroApiBusyError(RuntimeError):
    """Raised when the per-process Zotero API lock can't be acquired in time.

    Signals that another Zotero operation is still in flight (likely slow or
    stuck) — not that this call itself failed. Callers should surface a clear,
    retryable message rather than letting the request hang to a timeout.
    """


@contextmanager
def zotero_api_lock():
    """Hold the shared Zotero API lock for a block of code.

    The context-manager form of :func:`with_zotero_api_lock`, with identical
    semantics (bounded acquire, ZoteroApiBusyError for waiters, RLock
    reentrancy, ZOTERO_MCP_LOCK_TIMEOUT honoured). Use it when only part of a
    tool touches the Zotero API and the rest is long local work — parsing a
    downloaded PDF, running a subprocess — that no other tool needs to be
    blocked behind (#431).
    """
    timeout = _lock_timeout()
    if timeout <= 0:
        with _zotero_api_lock:
            yield
        return
    acquired = _zotero_api_lock.acquire(timeout=timeout)
    if not acquired:
        raise ZoteroApiBusyError(
            f"Another Zotero API operation is still in progress and did not "
            f"release within {timeout:.0f}s. This usually means a previous "
            f"call is slow or stuck (e.g. a large PDF upload or an "
            f"unreachable Zotero cloud). Please retry shortly; if it "
            f"persists, restart the Zotero MCP server."
        )
    try:
        yield
    finally:
        _zotero_api_lock.release()


def with_zotero_api_lock(func):
    """Serialize Zotero API access across concurrent MCP tool threads.

    Acquires the shared RLock with a bounded wait so a stuck op can't wedge
    every other tool into an opaque client timeout. The lock is reentrant, so
    nested decorated calls on the same thread (e.g. add_by_url -> add_by_doi)
    acquire instantly and are never blocked by this bound.
    """
    @functools.wraps(func)
    def wrapper(*args, **kwargs):
        with zotero_api_lock():
            return func(*args, **kwargs)
    return wrapper


_active_library_override: dict[str, str] = {}

_library_session: contextvars.ContextVar[str | None] = contextvars.ContextVar(
    "zotero_library_session", default=None,
)
_session_library_overrides: dict[str, dict[str, str]] = {}
_MAX_SESSION_OVERRIDES = 1024


@contextmanager
def library_session(session: str | None):
    """Scope library switches and lookups in this block to *session*."""
    token = _library_session.set(session)
    try:
        yield
    finally:
        _library_session.reset(token)


def _current_override() -> dict[str, str]:
    session = _library_session.get()
    if session is None:
        return _active_library_override
    return _session_library_overrides.get(session, {})


def set_active_library(library_id: str, library_type: str) -> None:
    """Set runtime library override for all subsequent get_zotero_client() calls."""
    session = _library_session.get()
    if session is None:
        _active_library_override["library_id"] = library_id
        _active_library_override["library_type"] = library_type
        return
    _session_library_overrides.pop(session, None)
    _session_library_overrides[session] = {
        "library_id": library_id, "library_type": library_type,
    }
    while len(_session_library_overrides) > _MAX_SESSION_OVERRIDES:
        _session_library_overrides.pop(next(iter(_session_library_overrides)))


def clear_active_library() -> None:
    """Clear runtime library override, reverting to environment variable defaults."""
    session = _library_session.get()
    if session is None:
        _active_library_override.clear()
    else:
        _session_library_overrides.pop(session, None)


def get_active_library() -> dict[str, str]:
    """Return the current active library override (empty dict if using defaults)."""
    return dict(_current_override())


@contextmanager
def temporary_active_library(library_id: str, library_type: str):
    """Context manager to temporarily override the active library.

    Restores the previous active library state (or clears it if there was none)
    when exiting the context.

    ``_active_library_override`` is a module-level global, not thread-local, so
    this must only be used while holding ``_zotero_api_lock`` (i.e. inside a
    ``with_zotero_api_lock``-wrapped tool) — otherwise a concurrent call could
    see, or override, another thread's active library mid-operation.
    """
    previous = get_active_library()
    set_active_library(library_id, library_type)
    try:
        yield
    finally:
        if previous:
            set_active_library(previous["library_id"], previous["library_type"])
        else:
            clear_active_library()


def get_active_group_id() -> int:
    """group_id (0 = personal, else Zotero groupID) of the library
    ``get_zotero_client()`` is currently scoped to."""

    override = _current_override()
    library_id = override.get("library_id") or os.getenv("ZOTERO_LIBRARY_ID") or "0"
    library_type = override.get("library_type") or os.getenv("ZOTERO_LIBRARY_TYPE", "user")
    if library_type == "group":
        try:
            return int(library_id)
        except (TypeError, ValueError):
            return 0
    return 0


@functools.lru_cache(maxsize=1)
def _pyzotero_httpx() -> ModuleType:
    """Return the HTTP library the installed pyzotero is built against.

    pyzotero 1.15 swapped ``httpx`` for ``httpx2`` — httpx 2.x, published
    under its own package name, with a disjoint class hierarchy. That matters
    to anything we hand pyzotero, because it funnels every response through::

        try:
            resp.raise_for_status()
        except httpx2.HTTPError as exc:
            error_handler(self, resp, exc)

    A response produced by an ``httpx`` client is not caught there, so
    ``error_handler`` never runs: no server backoff is recorded, no 429 is
    retried, and every error status reaches our call sites as a raw
    ``httpx.HTTPStatusError`` instead of the typed pyzotero exception they are
    written against (#512).

    The floor in pyproject.toml is ``pyzotero>=1.13.5``, which spans both eras,
    so resolve the module out of pyzotero rather than importing either name
    directly. Cached because the answer cannot change within a process — and so
    the fallback below warns once rather than on every client we build.
    """
    defining_module = sys.modules.get(zotero.Zotero.__module__)
    for name in ("httpx2", "httpx"):
        module = getattr(defining_module, name, None)
        if module is not None:
            return module
    logger.warning(
        "Could not determine which HTTP library pyzotero uses; falling back to "
        "httpx %s. If pyzotero is built against a different one, errors from "
        "the local Zotero API will bypass its typed error handling (#512).",
        httpx.__version__,
    )
    return httpx


_LOCAL_READ_TIMEOUT = 30.0
_LOCAL_WRITE_TIMEOUT = 120.0
_LOCAL_AUTHORIZE_TIMEOUT = 55.0


def _make_local_http_client(timeout: float = _LOCAL_READ_TIMEOUT) -> Any:
    """Return an HTTP client pinned to HTTP/1.1 for the local Zotero server.

    Zotero 8's local server (port 23119) only speaks HTTP/1.0. httpx defaults
    to attempting HTTP/2 negotiation, which the local server rejects with 502
    Bad Gateway — every tool call fails even though the MCP starts cleanly
    (#160). Forcing http1=True / http2=False on the transport keeps requests
    on HTTP/1.1 and the local API answers normally.

    Local mode is the only path where we supply the client rather than letting
    pyzotero build its own, so it is the only one that can get the library
    wrong. Build it from :func:`_pyzotero_httpx` so the responses it produces
    are the ones pyzotero's own error handling recognises (#512). Both
    libraries spell these transport options identically, so the HTTP/1.1 pin
    above crosses the switch unchanged.

    The explicit timeout is load-bearing, not tidying: see the comment on the
    constants above. Connect stays short because the server is on loopback —
    if it isn't listening we want to know immediately, not in two minutes.
    """
    http = _pyzotero_httpx()
    return http.Client(
        transport=http.HTTPTransport(http1=True, http2=False),
        follow_redirects=True,
        timeout=http.Timeout(timeout, connect=5.0),
    )


def _local_port() -> int:
    port = os.getenv("ZOTERO_LOCAL_PORT", "").strip() or "23119"
    if not port.isascii() or not port.isdecimal() or not 1 <= int(port) <= 65535:
        raise ValueError("ZOTERO_LOCAL_PORT must be a port number from 1 to 65535")
    return int(port)


def _local_endpoint() -> str:
    return f"http://127.0.0.1:{_local_port()}/api"


def _local_config_key() -> str:
    # A different port can serve a different profile. Preserve the legacy default.
    port = _local_port()
    return "local_api" if port == 23119 else f"local_api_{port}"


def _configure_local_client(zot: zotero.Zotero) -> zotero.Zotero:
    """Set the local endpoint and restore headers dropped by supplying our own client.

    pyzotero only calls default_headers() when it builds the httpx client
    itself, so an injected client sends neither User-Agent nor
    Zotero-API-Version: 3. Harmless while we only read; worth having once we
    start writing.

    Authorization is stripped deliberately. In hybrid mode this client is
    built with the zotero.org API key, and default_headers() turns that into
    `Authorization: Bearer <key>` — which would send a cloud credential to a
    local HTTP server that has no use for it. Local writes authenticate with
    Zotero-API-Key instead, attached per-request by pyzotero.
    """
    zot.endpoint = _local_endpoint()
    try:
        headers = {
            name: value
            for name, value in zot.default_headers().items()
            if name.lower() != "authorization"
        }
        zot.client.headers.update(headers)
    except Exception:
        pass
    return zot


def _with_api_url(zot: zotero.Zotero) -> zotero.Zotero:
    """Point a web API client at ZOTERO_API_URL when it is set.

    For a self-hosted server that speaks the Zotero Web API (e.g. altero) in
    place of api.zotero.org — the counterpart of Zotero desktop's
    extensions.zotero.api.url. pyzotero hard-codes its endpoint but reads it
    from the instance on every request, so overriding the attribute is enough.
    """
    url = os.getenv("ZOTERO_API_URL", "").strip()
    if url:
        zot.endpoint = url.rstrip("/")
    return zot


@dataclass
class AttachmentDetails:
    """Details about a Zotero attachment."""

    key: str
    title: str
    filename: str
    content_type: str


@dataclass
class AttachmentDownloadResult:
    """Result of downloading an attachment from one of the supported sources."""

    path: Path | None
    source: str | None
    errors: list[str]


def get_zotero_client() -> zotero.Zotero:
    """
    Get authenticated Zotero client using environment variables.

    If a runtime library override is active (via set_active_library()),
    those values take precedence over environment variables.

    Returns:
        A configured Zotero client instance.

    Raises:
        ValueError: If required environment variables are missing.
    """
    override = _current_override()
    library_id = override.get("library_id") or os.getenv("ZOTERO_LIBRARY_ID")
    library_type = override.get("library_type") or os.getenv("ZOTERO_LIBRARY_TYPE", "user")
    api_key = os.getenv("ZOTERO_API_KEY")
    local = os.getenv("ZOTERO_LOCAL", "").lower() in ["true", "yes", "1"]

    if local and not library_id:
        library_id = "0"

    if not local and not (library_id and api_key):
        raise ValueError(
            "Missing required environment variables. Please set ZOTERO_LIBRARY_ID and ZOTERO_API_KEY, "
            "or use ZOTERO_LOCAL=true for local Zotero instance."
        )

    zot = zotero.Zotero(
        library_id=library_id,
        library_type=library_type,
        api_key=api_key,
        local=local,
        client=_make_local_http_client() if local else None,
    )
    return _configure_local_client(zot) if local else _with_api_url(zot)


def get_local_zotero_client() -> zotero.Zotero | None:
    """
    Get a local Zotero client for file access (WebDAV/local storage).

    This client connects to the configured local Zotero instance.
    It's useful for accessing PDF files stored via WebDAV when the main
    client is configured for web API.

    Returns:
        A local Zotero client instance, or None if local Zotero is not available.
    """
    try:
        client = _configure_local_client(
            zotero.Zotero(
                library_id="0",
                library_type="user",
                api_key=None,
                local=True,
                client=_make_local_http_client(),
            )
        )
        client.items(limit=1)
        return client
    except Exception:
        return None


def get_web_zotero_client() -> zotero.Zotero | None:
    """
    Get a web API Zotero client for write operations.

    This client connects to the Zotero web API and can create/modify items.
    Requires ZOTERO_API_KEY and ZOTERO_LIBRARY_ID environment variables.

    Returns:
        A web API Zotero client instance, or None if credentials are not available.
    """
    library_id = os.getenv("ZOTERO_LIBRARY_ID")
    library_type = os.getenv("ZOTERO_LIBRARY_TYPE", "user")
    api_key = os.getenv("ZOTERO_API_KEY")

    if not library_id or not api_key:
        return None

    return _with_api_url(
        zotero.Zotero(
            library_id=library_id,
            library_type=library_type,
            api_key=api_key,
            local=False,
        )
    )


def is_local_zotero_available() -> bool:
    """Check if local Zotero instance is running and accessible."""
    client = get_local_zotero_client()
    return client is not None



ZOTERO_MCP_CONFIG_PATH = Path.home() / ".config" / "zotero-mcp" / "config.json"

LOCAL_API_KEY_ENV = "ZOTERO_LOCAL_API_KEY"
LOCAL_SERVER_ID_ENV = "ZOTERO_LOCAL_SERVER_ID"
LOCAL_WRITE_ENV = "ZOTERO_LOCAL_WRITE"
DEFAULT_APP_NAME = "Zotero MCP"

_local_write_state: dict[str, Any] = {}
_local_probe_cache: dict[str, Any] = {}
_LOCAL_PROBE_NEGATIVE_TTL = 60.0

_local_auth_lock = threading.Lock()


class ZoteroAuthInProgressError(RuntimeError):
    """Raised when an authorization dialog is already open."""


def load_zotero_mcp_config() -> dict:
    """Return the parsed ``~/.config/zotero-mcp/config.json``, or ``{}``.

    Missing file or parse errors yield an empty dict so callers can use
    ``.get(...)`` chains without guarding. Callers that intend to write the
    file back must use ``_readable_config_for_update`` instead — an empty dict
    here does not distinguish "no config" from "could not read it", and
    rewriting on the latter would discard the user's other settings.
    """
    try:
        return _readable_config_for_update()
    except OSError:
        return {}


def _readable_config_for_update() -> dict:
    """Parse the config file for a read-modify-write. Raises if unreadable.

    A config that exists but cannot be parsed must not be silently replaced:
    it also holds ``semantic_search`` and ``client_env``, and treating a
    transient read failure or a hand-editing typo as "empty" would drop both.
    """
    return read_config_for_update(ZOTERO_MCP_CONFIG_PATH)


def read_config_for_update(path: str | Path) -> dict:
    """``_readable_config_for_update`` for any config path. Raises OSError
    when the file exists but is not a JSON object (or not valid UTF-8 / JSON)."""
    path = Path(path)
    if not path.exists():
        return {}
    try:
        with open(path, encoding="utf-8") as f:
            data = json.load(f) or {}
    except ValueError as e:
        raise OSError(
            f"{path} is not valid JSON ({e}). Fix or remove "
            "the file; refusing to overwrite it and lose the other settings."
        ) from e
    if not isinstance(data, dict):
        raise OSError(f"{path} does not hold a JSON object; refusing to overwrite it.")
    return data


def _local_write_enabled() -> bool:
    """Honour the ZOTERO_LOCAL_WRITE kill switch. Unset or "auto" means on."""
    raw = os.getenv(LOCAL_WRITE_ENV, "").strip().lower()
    if not raw or raw == "auto":
        return True
    return raw in {"true", "yes", "1"}


def probe_local_server_id(timeout: float = 3.0, force: bool = False) -> str | None:
    """Return the local Zotero server ID, or None if this build has no writes.

    Every local API response carries a Zotero-Server-ID header; a build that
    predates local write support carries none. GET /api/ (the trailing slash
    matters — bare /api is a 404) is the cheapest way to ask.

    Never called at import or from the write path itself: only the capability
    tool, the CLI, and the message shown when writes are unavailable.
    """
    endpoint = _local_endpoint()
    cached_at = _local_probe_cache.get("checked_at")
    if not force and cached_at is not None and _local_probe_cache.get("endpoint") == endpoint:
        server_id = _local_probe_cache.get("server_id")
        if server_id or (time.monotonic() - cached_at) < _LOCAL_PROBE_NEGATIVE_TTL:
            return server_id

    server_id = None
    reachable = False
    try:
        with _make_local_http_client(timeout) as http:
            resp = http.get(endpoint + "/")
            reachable = True
            server_id = resp.headers.get("zotero-server-id")
    except Exception:
        server_id = None

    _local_probe_cache["endpoint"] = endpoint
    _local_probe_cache["server_id"] = server_id
    _local_probe_cache["reachable"] = reachable
    _local_probe_cache["checked_at"] = time.monotonic()
    return server_id


def local_server_unreachable() -> bool:
    """Whether the last probe found nothing listening at the local API endpoint.

    False when Zotero answered, and when no probe has said otherwise.
    """
    probe_local_server_id()
    return _local_probe_cache.get("reachable") is False


def get_local_write_credentials() -> tuple[str | None, str | None, str | None]:
    """Return (api_key, server_id, source) for local writes.

    Precedence: credentials granted in this process, then the environment,
    then the config file. Source is "session", "env", "config" or None.
    """
    if _local_write_state.get("port", 23119) == _local_port() and (key := _local_write_state.get("key")):
        return key, _local_write_state.get("server_id"), "session"

    if key := os.getenv(LOCAL_API_KEY_ENV, "").strip():
        return key, os.getenv(LOCAL_SERVER_ID_ENV, "").strip() or None, "env"

    stored = load_zotero_mcp_config().get(_local_config_key()) or {}
    if key := stored.get("key"):
        return key, stored.get("server_id"), "config"

    return None, None, None


def _local_key_remembered() -> bool | None:
    """Whether the active key was granted with "Always Allow", if we know."""
    _key, _server_id, source = get_local_write_credentials()
    if source == "session":
        return _local_write_state.get("remember")
    if source == "config":
        return (load_zotero_mcp_config().get(_local_config_key()) or {}).get("remember")
    return None


def _write_config(config: dict) -> None:
    """Persist the config file, owner-only, replacing it atomically."""
    from zotero_mcp.utils import write_json_atomic

    write_json_atomic(ZOTERO_MCP_CONFIG_PATH, config)


def store_local_write_credentials(
    key: str, server_id: str | None, remember: bool, app_name: str = DEFAULT_APP_NAME
) -> Path | None:
    """Cache credentials for this process and persist them. Returns the path.

    Persisted in a separate section per local port instead of ``client_env``,
    which ``setup_helper._write_standalone_config`` rebuilds from scratch on
    every ``zotero-mcp setup`` run and would silently drop the key.

    Returns None if the file could not be written, including when it exists
    but cannot be parsed — the session copy is still set, so the caller can
    keep working and warn.
    """
    _local_write_state.update(key=key, server_id=server_id, remember=remember, port=_local_port())

    try:
        config = _readable_config_for_update()
        config[_local_config_key()] = {
            "key": key,
            "server_id": server_id,
            "remember": remember,
            "app_name": app_name,
            "granted": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        }
        _write_config(config)
        return ZOTERO_MCP_CONFIG_PATH
    except OSError:
        return None


def clear_local_write_credentials() -> bool:
    """Forget the local API key. True if anything was actually cleared.

    Covers the session copy as well as the stored one, so a key granted during
    this run reports honestly instead of "nothing to remove". A key supplied
    through the environment cannot be cleared from here — the caller is
    expected to say so.
    """
    cleared = bool(_local_write_state) and _local_write_state.get("port", 23119) == _local_port()
    if cleared:
        _local_write_state.clear()

    try:
        config = _readable_config_for_update()
    except OSError:
        return cleared
    if _local_config_key() not in config:
        return cleared
    del config[_local_config_key()]
    try:
        _write_config(config)
        return True
    except OSError:
        return cleared


def get_local_write_client() -> zotero.Zotero | None:
    """Return a local Zotero client authorized to write, or None.

    None — never an exception — when local writes are switched off, when we
    aren't in local mode, or when no key has been granted yet. Callers treat
    that as "fall back to the web API".
    """
    if not _local_write_enabled() or not is_local_mode():
        return None

    key, server_id, _source = get_local_write_credentials()
    if not key:
        return None

    override = _current_override()
    library_type = override.get("library_type") or os.getenv("ZOTERO_LIBRARY_TYPE", "user")
    library_id = override.get("library_id") or os.getenv("ZOTERO_LIBRARY_ID")
    if not library_type.startswith("group"):
        library_id = "0"
    elif not library_id:
        return None

    zot = zotero.Zotero(
        library_id=library_id,
        library_type=library_type,
        api_key=None,
        local=True,
        client=_make_local_http_client(_LOCAL_WRITE_TIMEOUT),
        server_id=server_id or None,
        local_api_key=key,
    )
    return _configure_local_client(zot)


def authorize_local_api(
    app_name: str = DEFAULT_APP_NAME,
    timeout: float = _LOCAL_AUTHORIZE_TIMEOUT,
    persist: bool = True,
) -> dict:
    """Ask Zotero for a local API key. Blocks on a dialog in the Zotero app.

    Returns pyzotero's response — a ``key`` and a ``remember`` flag — with the
    server id added. ``remember`` is False when the user chose "Allow" rather
    than "Always Allow", which makes the key valid for exactly one write.

    Raises ZoteroAuthInProgressError if a dialog is already open, and lets
    pyzotero's LocalAPIDeniedError / TooManyRequestsError / UnsupportedParams-
    Error through for the caller to phrase.
    """
    if not _local_auth_lock.acquire(blocking=False):
        raise ZoteroAuthInProgressError(
            "A Zotero authorization dialog is already open. Answer it in "
            "Zotero, then retry."
        )
    try:
        zot = zotero.Zotero(
            library_id="0",
            library_type="user",
            api_key=None,
            local=True,
            client=_make_local_http_client(timeout),
        )
        _configure_local_client(zot)
        result = dict(zot.authorize_local(app_name))
        result["server_id"] = zot.server_id
        remember = bool(result.get("remember"))

        if persist and remember:
            result["stored_at"] = store_local_write_credentials(
                result["key"], zot.server_id, remember, app_name
            )
        else:
            _local_write_state.update(
                {
                    "port": _local_port(),
                    "key": result["key"],
                    "server_id": zot.server_id,
                    "remember": remember,
                }
            )
        return result
    finally:
        _local_auth_lock.release()


def get_write_capabilities(probe: bool = True) -> dict[str, Any]:
    """Describe how (and whether) writes can reach Zotero right now."""
    local_mode = is_local_mode()
    key, server_id, source = get_local_write_credentials()
    has_web = bool(os.getenv("ZOTERO_LIBRARY_ID") and os.getenv("ZOTERO_API_KEY"))
    probed_id = probe_local_server_id() if (probe and local_mode) else None

    if not local_mode:
        mode = "web" if has_web else "none"
    elif key and _local_write_enabled():
        mode = "local"
    elif has_web:
        mode = "hybrid"
    else:
        mode = "none"

    return {
        "mode": mode,
        "local_mode": local_mode,
        "local_write_enabled": _local_write_enabled(),
        "server_supports_local_writes": bool(probed_id),
        "server_id": probed_id or server_id,
        "has_local_key": bool(key),
        "local_key_source": source,
        "local_key_remember": _local_key_remembered(),
        "has_web_credentials": has_web,
    }


def format_item_metadata(item: dict[str, Any], include_abstract: bool = True) -> str:
    """
    Format a Zotero item's metadata as markdown.

    Args:
        item: A Zotero item dictionary.
        include_abstract: Whether to include the abstract in the output.

    Returns:
        Markdown-formatted metadata.
    """
    data = item.get("data", {})
    item_type = data.get("itemType", "unknown")

    heading = item_display_title(data)

    lines = [
        f"# {heading}",
        f"**Type:** {item_type}",
        f"**Item Key:** {data.get('key')}",
    ]

    if data.get("deleted"):
        lines.append("**Status:** 🗑️ In Trash (recoverable from Zotero Trash view)")

    if data.get("retracted") is True:
        lines.append("**Retraction:** Flagged as retracted by Zotero (cached local status)")

    if date := item_display_date(data):
        lines.append(f"**Date:** {date}")

    if creators := data.get("creators", []):
        lines.append(f"**Authors:** {format_creators(creators)}")

    if item_type == "journalArticle":
        if journal := data.get("publicationTitle"):
            journal_info = f"**Journal:** {journal}"
            if volume := data.get("volume"):
                journal_info += f", Volume {volume}"
            if issue := data.get("issue"):
                journal_info += f", Issue {issue}"
            if pages := data.get("pages"):
                journal_info += f", Pages {pages}"
            lines.append(journal_info)
    elif item_type == "bookSection":
        if book_title := data.get("bookTitle"):
            lines.append(f"**Book:** {book_title}")
        if pages := data.get("pages"):
            lines.append(f"**Pages:** {pages}")

    if publisher := data.get("publisher"):
        lines.append(f"**Publisher:** {publisher}")
    if place := data.get("place"):
        lines.append(f"**Place:** {place}")

    if doi := data.get("DOI"):
        lines.append(f"**DOI:** {doi}")
    if isbn := data.get("ISBN"):
        lines.append(f"**ISBN:** {isbn}")
    if issn := data.get("ISSN"):
        lines.append(f"**ISSN:** {issn}")
    if url := redact_signed_attachment_url(data).get("url"):
        lines.append(f"**URL:** {url}")

    _shown = {
        "key", "itemType", "title", "date", "creators", "tags", "collections",
        "relations", "abstractNote", "extra", "note", "deleted", "version",
        "dateAdded", "dateModified", "parentItem", "filename", "contentType",
        "publicationTitle", "bookTitle", "volume", "issue", "pages",
        "publisher", "place", "DOI", "ISBN", "ISSN", "url", "shortTitle",
        "accessDate", "libraryCatalog", "callNumber", "archive",
        "archiveLocation", "rights", "language",
    }
    try:
        _shown.add(schema.resolve_field(item_type, "title"))
        _shown.add(schema.resolve_field(item_type, "date"))
        _type_fields = schema.valid_fields(item_type)
    except Exception:
        _type_fields = set()

    _extra_lines = []
    for field in sorted(_type_fields - _shown):
        value = data.get(field)
        if value and isinstance(value, str):
            label = re.sub(r"(?<!^)(?=[A-Z])", " ", field).title()
            _extra_lines.append(f"**{label}:** {value}")
    lines.extend(_extra_lines)

    if extra := data.get("extra"):
        lines.extend(["", "## Extra", extra])

        for line in extra.splitlines():
            if "citation key" in line.lower():
                key_part = line.split(":", 1)[1].strip() if ":" in line else line.strip()
                lines.append(f"**Citation Key (from Extra):** {key_part}")
                break

    if tags := data.get("tags"):
        tag_list = [f"`{tag['tag']}`" for tag in tags]
        if tag_list:
            lines.append(f"**Tags:** {' '.join(tag_list)}")

    if include_abstract and (abstract := data.get("abstractNote")):
        lines.extend(["", "## Abstract", abstract])

    if item_type == "note" and (note_body := data.get("note")):
        lines.extend(["", "## Note", html_to_text(note_body)])

    dc_relations = data.get("relations", {}).get("dc:relation", [])
    if isinstance(dc_relations, str):
        dc_relations = [dc_relations]
    if dc_relations:
        related_keys = [uri.rstrip("/").split("/")[-1] for uri in dc_relations]
        lines.extend(["", "## Related Items", *[f"- {k}" for k in related_keys]])

    if collections := data.get("collections", []):
        lines.append(f"**Collections:** {', '.join(collections)}")

    if "meta" in item and item["meta"].get("numChildren", 0) > 0:
        lines.append(f"**Notes/Attachments:** {item['meta']['numChildren']}")

    return "\n\n".join(lines)


def generate_bibtex(item: dict[str, Any]) -> str:
    """
    Generate BibTeX format for a Zotero item.

    Args:
        item: Zotero item data

    Returns:
        BibTeX formatted string
    """
    data = item.get("data", {})
    item_key = data.get("key") or item.get("key")

    trash_marker = "% Status: in trash\n" if data.get("deleted") else ""

    try:
        from zotero_mcp.better_bibtex_client import ZoteroBetterBibTexAPI

        if item_key:
            bibtex = ZoteroBetterBibTexAPI(port=_local_port())

            if bibtex.is_zotero_running():
                exported = bibtex.export_bibtex(item_key)
                if exported and exported.strip():
                    return trash_marker + exported
                logger.warning(
                    "Better BibTeX returned no entry for %s; "
                    "falling back to local BibTeX generation", item_key
                )

    except Exception as e:
        logger.warning(
            "Better BibTeX export failed for %s (%s); "
            "falling back to local BibTeX generation", item_key, e
        )

    item_type = data.get("itemType", "misc")

    if item_type in ["attachment", "note"]:
        raise ValueError(f"Cannot export BibTeX for item type '{item_type}'")

    type_map = {
        "journalArticle": "article",
        "book": "book",
        "bookSection": "incollection",
        "conferencePaper": "inproceedings",
        "thesis": "phdthesis",
        "report": "techreport",
        "webpage": "misc",
        "manuscript": "unpublished"
    }

    creators = data.get("creators", [])
    author = ""
    if creators:
        first = creators[0]
        author = first.get("lastName", first.get("name", "").split()[-1] if first.get("name") else "").replace(" ", "")

    _display_date = item_display_date(data)
    _year_match = re.search(r"\b(\d{4})\b", _display_date) if _display_date else None
    year = _year_match.group(1) if _year_match else "nodate"
    cite_key = f"{author}{year}_{item_key}" if item_key else f"{author}{year}"
    if not cite_key:
        cite_key = "untitled"

    bib_type = type_map.get(item_type, "misc")
    lines = [f"@{bib_type}{{{cite_key},"]

    resolved = dict(data)
    if title := item_display_title(data):
        if title not in ("Untitled", "Untitled Note"):
            resolved["title"] = title

    field_mappings = [
        ("title", "title"),
        ("publicationTitle", "journal"),
        ("bookTitle", "booktitle"),
        ("proceedingsTitle", "booktitle"),
        ("volume", "volume"),
        ("issue", "number"),
        ("pages", "pages"),
        ("publisher", "publisher"),
        ("place", "address"),
        ("DOI", "doi"),
        ("ISBN", "isbn"),
        ("ISSN", "issn"),
        ("url", "url"),
        ("abstractNote", "abstract")
    ]

    for zotero_field, bibtex_field in field_mappings:
        if value := resolved.get(zotero_field):
            value = value.replace("{", "\\{").replace("}", "\\}")
            lines.append(f'  {bibtex_field} = {{{value}}},')

    if creators:
        authors = []
        for creator in creators:
            if creator.get("creatorType") == "author":
                if "lastName" in creator and "firstName" in creator:
                    authors.append(f"{creator['lastName']}, {creator['firstName']}")
                elif "name" in creator:
                    authors.append(creator["name"])
        if authors:
            lines.append(f'  author = {{{" and ".join(authors)}}},')

    if year != "nodate":
        lines.append(f'  year = {{{year}}},')

    if lines[-1].endswith(','):
        lines[-1] = lines[-1][:-1]
    lines.append("}")

    return trash_marker + "\n".join(lines)


def configured_attachment_priority() -> tuple[str, ...]:
    """The user's ``attachment_priority``, or the default if unset/unreadable.

    Imported lazily because ``config`` is not a dependency of this module at
    import time and a missing config must never break attachment lookup.
    """
    try:
        from zotero_mcp.config import load_config

        configured = load_config().semantic_search.extraction.attachment_priority
    except Exception:
        return normalize_attachment_priority(None)
    return normalize_attachment_priority(configured)


def get_attachment_details(
    zot: zotero.Zotero, item: dict[str, Any], priority=None
) -> AttachmentDetails | None:
    """
    Get attachment details for a Zotero item, finding the most relevant attachment.

    Passing a key that names an attachment *directly* returns that attachment
    unchanged, without consulting ``priority``. That short-circuit is
    supported and deliberate: it is how a caller reads one specific file on
    an item that has several (#378).

    Args:
        zot: A Zotero client instance.
        item: A Zotero item dictionary.
        priority: Attachment kinds in preference order. ``None`` uses the
            configured ``attachment_priority``. Callers that need one
            specific kind should say so — ``zotero_read_pdf_pages`` passes
            ``("pdf",)`` so a markdown-first configuration cannot hand it a
            file it has no way to read.

    Returns:
        AttachmentDetails if found, None otherwise.
    """
    data = item.get("data", {})
    item_type = data.get("itemType")
    item_key = data.get("key") or item.get("key")

    if item_type == "attachment":
        return AttachmentDetails(
            key=item_key,
            title=data.get("title", "Untitled"),
            filename=data.get("filename", ""),
            content_type=data.get("contentType", ""),
        )

    if priority is None:
        priority = configured_attachment_priority()

    try:
        children = _paginate(zot.children, item_key)

        candidates = []
        for child in children:
            child_data = child.get("data", {})
            if child_data.get("itemType") != "attachment":
                continue
            content_type = child_data.get("contentType", "")
            filename = child_data.get("filename", "")
            title = child_data.get("title", "Untitled")
            key = child.get("key", "")

            category = categorize_attachment(filename or title, content_type) or "other"

            size_proxy = len(child_data.get("md5") or "")

            candidates.append((
                category,
                size_proxy,
                AttachmentDetails(
                    key=key,
                    title=title,
                    filename=filename,
                    content_type=content_type,
                ),
            ))

        if (chosen := pick_by_priority(candidates, priority)) is not None:
            return chosen
    except Exception:
        pass

    return None


def download_attachment_file(
    attachment_key: str,
    destination_dir: str | Path,
    filename: str | None = None,
    *,
    local_client: zotero.Zotero | None = None,
    web_client: zotero.Zotero | None = None,
    enable_webdav: bool = True,
    in_place: bool = False,
) -> AttachmentDownloadResult:
    """
    Download an attachment using the best available source.

    ``in_place=True`` returns a file already in local storage by its own path
    instead of copying it. Only for callers that read the file and never
    modify or delete it; anything else must take the copy (#372).

    The fallback order is:
    1. local Zotero storage, resolved straight off the local SQLite DB
    2. local Zotero API (works with local storage or desktop-managed WebDAV)
    3. Direct WebDAV access via environment variables
    4. Zotero Web API (works with Zotero cloud storage)

    Step 1 exists because none of the later steps can serve a *linked* file.
    The local API answers ``/file`` for a linked attachment with a 302 to a
    ``file://`` URL, which httpx refuses to follow ("unsupported protocol"),
    and a linked file is by definition never uploaded to WebDAV or Zotero
    storage — so all three remaining sources fail on an attachment that is
    sitting readable on the same disk. Reading the path out of the DB avoids
    the redirect entirely and is faster for ordinary stored files too.
    """
    destination = Path(destination_dir)
    destination.mkdir(parents=True, exist_ok=True)
    target_name = Path(filename or f"{attachment_key}.bin").name
    target_path = destination / target_name
    errors: list[str] = []

    def _cleanup_target() -> None:
        if target_path.exists() and target_path.stat().st_size == 0:
            target_path.unlink()

    def _try_local_storage() -> AttachmentDownloadResult | None:
        """Resolve the attachment off disk via the local Zotero SQLite DB.

        Gated on local mode so a web-API user pointed at a group library never
        matches an unrelated same-key row in a personal DB that happens to
        exist on the machine.
        """
        try:
            from zotero_mcp.config import load_config
            from zotero_mcp.local_db import LocalZoteroReader
            from zotero_mcp.utils import is_local_mode

            if not is_local_mode():
                return None

            with LocalZoteroReader(db_path=load_config().resolve_zotero_db_path()) as reader:
                resolved = reader.resolve_attachment_file(attachment_key)
            if not (resolved and resolved.stat().st_size > 0):
                return None

            if in_place:
                return AttachmentDownloadResult(path=resolved, source="Local storage", errors=errors)

            shutil.copyfile(resolved, target_path)
            return AttachmentDownloadResult(
                path=target_path,
                source="Local storage",
                errors=errors,
            )
        except Exception as exc:
            errors.append(f"Local storage: {exc}")
            _cleanup_target()

        return None

    def _try_dump(label: str, zot_client: zotero.Zotero | None) -> AttachmentDownloadResult | None:
        if zot_client is None:
            return None

        try:
            zot_client.dump(attachment_key, filename=target_name, path=str(destination))
            if target_path.exists() and target_path.stat().st_size > 0:
                return AttachmentDownloadResult(
                    path=target_path,
                    source=label,
                    errors=errors,
                )
            errors.append(f"{label}: file was not created")
        except Exception as exc:
            errors.append(f"{label}: {exc}")
        finally:
            _cleanup_target()

        return None

    storage_result = _try_local_storage()
    if storage_result:
        return storage_result

    local_result = _try_dump("Local Zotero", local_client)
    if local_result:
        return local_result

    if enable_webdav:
        try:
            webdav_path = download_attachment_from_webdav(
                attachment_key,
                destination,
                expected_filename=target_name,
            )
            if webdav_path.exists() and webdav_path.stat().st_size > 0:
                return AttachmentDownloadResult(
                    path=webdav_path,
                    source="WebDAV",
                    errors=errors,
                )
            errors.append("WebDAV: downloaded file was empty")
        except WebDAVNotConfiguredError:
            pass
        except Exception as exc:
            errors.append(f"WebDAV: {exc}")

    web_result = _try_dump("Web API", web_client)
    if web_result:
        return web_result

    return AttachmentDownloadResult(path=None, source=None, errors=errors)


def convert_to_markdown(file_path: str | Path, *, max_pages: int | None = None) -> str:
    """
    Convert a downloaded attachment to markdown.

    Args:
        file_path: Path to the file to convert.
        max_pages: For PDFs, extract only the first N pages.

    Returns:
        Markdown text, or a human-readable error string on failure.
    """
    doc = extract_file(file_path, max_pages=max_pages)
    if doc is None:
        return f"Error converting file to markdown: {Path(file_path).name}"
    return doc.text
