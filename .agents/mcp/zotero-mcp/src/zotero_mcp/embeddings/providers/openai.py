"""OpenAI (and OpenAI-compatible) embedding function."""

import base64
import os
import struct
from typing import Any

from chromadb.utils.embedding_functions import register_embedding_function

from zotero_mcp.embeddings.base import RemoteEmbeddingFunction


@register_embedding_function
class OpenAIEmbeddingFunction(RemoteEmbeddingFunction):
    """Custom OpenAI embedding function for ChromaDB.

    Registered under the name "openai" so ChromaDB rebuilds it (rather than its
    own incompatible built-in of the same name) when reloading a persisted
    collection's config. ChromaDB >=1.x reconstructs the embedding function by
    name from the stored config during upsert; without registration the name
    collides with the built-in, whose build_from_config rejects our
    {model_name, base_url} config.
    """

    max_input_tokens = 8000

    DEFAULT_REQUEST_BATCH_SIZE = 64
    default_request_batch_size = DEFAULT_REQUEST_BATCH_SIZE

    max_request_tokens = 290_000

    DEFAULT_TOKENS_PER_MINUTE = 950_000.0
    default_tokens_per_minute = DEFAULT_TOKENS_PER_MINUTE

    DEFAULT_MAX_PARALLEL_REQUESTS = 4
    max_parallel_requests_default = DEFAULT_MAX_PARALLEL_REQUESTS

    chars_per_token = 3
    default_api_host = "api.openai.com"

    def __init__(self, model_name: str = "text-embedding-3-small", api_key: str | None = None,
                 base_url: str | None = None, request_batch_size: int | None = None,
                 rate_limit_rps: float | None = None,
                 max_parallel_requests: int | None = None,
                 max_retries: int | None = None,
                 tokens_per_minute: float | None = None,
                 dimensions: int | None = None):
        import threading
        self.api_key = api_key or os.getenv("OPENAI_API_KEY")
        self._rate_lock = threading.Lock()
        self._last_request_ts: float = 0.0
        self.dimensions: int | None = int(dimensions) if dimensions else None
        if not self.api_key:
            raise ValueError("OpenAI API key is required")

        self._init_common(
            model_name=model_name,
            base_url=base_url or os.getenv("OPENAI_BASE_URL"),
            request_batch_size=request_batch_size,
            rate_limit_rps=rate_limit_rps,
            max_parallel_requests=max_parallel_requests,
            max_retries=max_retries,
            tokens_per_minute=tokens_per_minute,
        )

        try:
            import openai
            client_kwargs = {"api_key": self.api_key}
            if self.base_url:
                client_kwargs["base_url"] = self.base_url
            self.client = openai.OpenAI(**client_kwargs)
        except ImportError:
            raise ImportError("openai package is required for OpenAI embeddings")

    @staticmethod
    def name() -> str:
        return "openai"

    def get_config(self) -> dict[str, Any]:
        return {
            "model_name": self.model_name,
            "base_url": self.base_url,
            "api_key_env_var": "OPENAI_API_KEY",
            "api_base": self.base_url,
            "dimensions": getattr(self, "dimensions", None),
            **self._common_config(),
        }

    @staticmethod
    def build_from_config(config: dict[str, Any]) -> "OpenAIEmbeddingFunction":
        api_key = config.get("api_key")
        if not api_key and config.get("api_key_env_var"):
            api_key = os.getenv(config["api_key_env_var"])
        return OpenAIEmbeddingFunction(
            model_name=config.get("model_name", "text-embedding-3-small"),
            api_key=api_key,
            base_url=config.get("base_url") or config.get("api_base"),
            request_batch_size=config.get("request_batch_size"),
            rate_limit_rps=config.get("rate_limit_rps"),
            max_parallel_requests=config.get("max_parallel_requests"),
            max_retries=config.get("max_retries"),
            tokens_per_minute=config.get("tokens_per_minute"),
            dimensions=config.get("dimensions"),
        )

    def _wait_for_rate_limit(self) -> None:
        """Fixed-interval pacing to keep requests under ``rate_limit_rps``.

        Superseded by the shared :class:`AdaptiveRateLimiter`, which paces on a
        token budget rather than a request interval and is what the embedding
        path now goes through. Kept because ``rate_limit_rps`` remains a
        supported config key and this is still its most direct expression, and
        because a test exercises it on its own.
        """
        rps = self.rate_limit_rps
        if not rps or rps <= 0:
            return
        import time
        with self._rate_lock:
            min_interval = 1.0 / rps
            wait = min_interval - (time.monotonic() - self._last_request_ts)
            if wait > 0:
                time.sleep(wait)
            self._last_request_ts = time.monotonic()

    def _embed_batch(self, texts: list[str], is_query: bool = False) -> Any:
        """One embeddings request, returning ``(vectors, headers)``.

        ``encoding_format="float"`` is set explicitly. The OpenAI SDK otherwise
        negotiates base64 by default, which OpenRouter's Gemini embedding
        providers (e.g. ``google/gemini-embedding-001``) do not return reliably —
        the SDK then raises "No embedding data received" intermittently. Forcing
        float makes every OpenAI-compatible backend, native OpenAI included,
        respond deterministically.

        Exception: Voyage AI (``api.voyageai.com``), reachable through this
        provider via ``base_url``, only accepts ``encoding_format="base64"``
        and rejects ``"float"`` with a 400. Send base64 there and decode it
        below: the SDK decodes base64 only when it chose that format itself,
        not when the caller passes ``encoding_format`` explicitly. Voyage
        requests also carry ``input_type`` (``"document"`` for corpus
        ingestion, ``"query"`` for retrieval), mirroring Gemini's
        ``task_type``; it rides in ``extra_body`` because the typed
        ``create()`` has no such kwarg.

        Headers come back via ``with_raw_response`` where the SDK offers it, so
        the limiter can read whatever rate-limit headroom the provider reports.
        OpenAI-compatible backends and test doubles that do not expose it fall
        back to the plain call and simply report no headers.
        """
        embeddings_api = self.client.embeddings
        raw_api = getattr(embeddings_api, "with_raw_response", None)
        voyage = bool(self.base_url and "voyageai" in self.base_url)
        request = {
            "model": self.model_name,
            "input": texts,
            "encoding_format": "base64" if voyage else "float",
        }
        if voyage:
            request["extra_body"] = {"input_type": "query" if is_query else "document"}
        dims = getattr(self, "dimensions", None)
        if dims:
            request["dimensions"] = dims

        if raw_api is not None:
            raw = raw_api.create(**request)
            response = raw.parse()
            headers = getattr(raw, "headers", None)
        else:
            response = embeddings_api.create(**request)
            headers = None

        embeddings = [data.embedding for data in response.data]
        if voyage:
            def _decode(value):
                if isinstance(value, str):
                    raw_bytes = base64.b64decode(value, validate=True)
                    n = len(raw_bytes) // 4
                    return list(struct.unpack(f"<{n}f", raw_bytes[: n * 4]))
                return value

            embeddings = [_decode(e) for e in embeddings]
        return embeddings, headers

    def _classify_error(self, exc: Exception) -> tuple[bool, float | None]:
        """Retry rate limits and server-side failures; fail fast on the rest."""
        try:
            import openai
        except ImportError:
            return False, None

        if isinstance(exc, openai.RateLimitError):
            return True, self._parse_retry_after(exc)
        if isinstance(exc, openai.APIStatusError) and exc.status_code >= 500:
            return True, None
        if isinstance(exc, (openai.APIConnectionError, openai.APITimeoutError)):
            return True, None
        return False, None

    def _unreachable_reason(self, exc: Exception) -> str | None:
        """Connection errors, timeouts, 401 and 403 mean "API unreachable"."""
        try:
            import openai
        except ImportError:
            return None

        if isinstance(exc, openai.APITimeoutError):
            return "timed out"
        if isinstance(exc, openai.APIConnectionError):
            return "connection failed"
        if isinstance(exc, openai.APIStatusError) and exc.status_code in (401, 403):
            return f"HTTP {exc.status_code}"
        return None

    @staticmethod
    def _parse_retry_after(exc: Exception) -> float | None:
        """Seconds from a response's Retry-After header, if it carried one."""
        response = getattr(exc, "response", None)
        headers = getattr(response, "headers", None)
        if headers is None or not hasattr(headers, "get"):
            return None
        value = headers.get("retry-after") or headers.get("Retry-After")
        try:
            return float(value) if value is not None else None
        except (TypeError, ValueError):
            return None

    def truncate(self, text: str, max_tokens: int) -> str:
        """Truncate using tiktoken cl100k_base (correct for OpenAI models)."""
        if len(text.encode("utf-8")) <= max_tokens:
            return text
        try:
            import tiktoken
            if not hasattr(self, '_tokenizer'):
                self._tokenizer = tiktoken.get_encoding("cl100k_base")
            tokens = self._tokenizer.encode(text, disallowed_special=())
            if len(tokens) > max_tokens:
                tokens = tokens[:max_tokens]
                text = self._tokenizer.decode(tokens)
        except ImportError:
            max_chars = max_tokens * 3
            if len(text) > max_chars:
                text = text[:max_chars]
        return text
