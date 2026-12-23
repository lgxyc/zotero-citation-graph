"""Ollama embedding function, backed by Ollama's local HTTP API."""

import os
from typing import Any

from chromadb.utils.embedding_functions import register_embedding_function

from zotero_mcp.embeddings.base import RemoteEmbeddingFunction


@register_embedding_function
class OllamaEmbeddingFunction(RemoteEmbeddingFunction):
    """Custom Ollama embedding function for ChromaDB.

    Uses Ollama's local HTTP API. Registered under the name ``ollama`` so
    ChromaDB can rebuild persisted collections that were created with this
    embedding function.

    A local server has no published request or token ceiling to pace
    against and processes sequentially regardless of client-side concurrency,
    so unlike the cloud providers this class does not raise
    ``max_parallel_requests_default`` or set a ``default_tokens_per_minute``
    — both stay at the base class's conservative defaults (1 and unset).
    """

    max_input_tokens = 8000

    DEFAULT_TIMEOUT = 120

    DEFAULT_REQUEST_BATCH_SIZE = 64
    default_request_batch_size = DEFAULT_REQUEST_BATCH_SIZE

    GEMMA_QUERY_PREFIX = "task: search result | query: "
    GEMMA_DOC_PREFIX = "title: none | text: "
    GEMMA_PREFIX_TOKEN_BUDGET = 16

    def __init__(self, model_name: str = "qwen3-embedding", base_url: str | None = None,
                 url: str | None = None, timeout: int | None = None,
                 request_batch_size: int | None = None,
                 rate_limit_rps: float | None = None,
                 max_parallel_requests: int | None = None,
                 max_retries: int | None = None,
                 tokens_per_minute: float | None = None,
                 query_instruction: str | None = None):
        if query_instruction is not None and not isinstance(query_instruction, str):
            raise ValueError("query_instruction must be a string or null")
        self.query_instruction = (query_instruction or "").strip()
        resolved_base_url = (
            base_url or url or os.getenv("OLLAMA_BASE_URL") or "http://localhost:11434"
        ).rstrip("/")
        self.timeout = int(timeout) if timeout else self.DEFAULT_TIMEOUT

        self._init_common(
            model_name=model_name,
            base_url=resolved_base_url,
            request_batch_size=request_batch_size,
            rate_limit_rps=rate_limit_rps,
            max_parallel_requests=max_parallel_requests,
            max_retries=max_retries,
            tokens_per_minute=tokens_per_minute,
        )
        self.url = self.base_url
        if self._is_embeddinggemma():
            self.max_input_tokens = type(self).max_input_tokens - self.GEMMA_PREFIX_TOKEN_BUDGET

    def _is_embeddinggemma(self) -> bool:
        """True for any EmbeddingGemma tag, e.g. ``embeddinggemma-2:270m-bf16-text``."""
        return "embeddinggemma" in (getattr(self, "model_name", "") or "").lower()

    def _gemma_prefixed(self, prefix: str, text: str) -> str:
        """Prepend ``prefix`` for EmbeddingGemma models; identity for others."""
        return f"{prefix}{text}" if self._is_embeddinggemma() else text

    def _prepare_document(self, text: str) -> str:
        return self._gemma_prefixed(self.GEMMA_DOC_PREFIX, text)

    def _prepare_query(self, text: str) -> str:
        instruction = getattr(self, "query_instruction", "")
        if instruction:
            return f"Instruct: {instruction}\nQuery: {text}"
        return self._gemma_prefixed(self.GEMMA_QUERY_PREFIX, text)

    @staticmethod
    def name() -> str:
        return "ollama"

    def get_config(self) -> dict[str, Any]:
        return {
            "model_name": self.model_name,
            "base_url": self.base_url,
            "url": self.base_url,
            "timeout": self.timeout,
            "query_instruction": getattr(self, "query_instruction", ""),
            **self._common_config(),
        }

    @staticmethod
    def build_from_config(config: dict[str, Any]) -> "OllamaEmbeddingFunction":
        return OllamaEmbeddingFunction(
            model_name=config.get("model_name", "qwen3-embedding"),
            base_url=config.get("base_url") or config.get("url"),
            timeout=config.get("timeout"),
            request_batch_size=config.get("request_batch_size"),
            rate_limit_rps=config.get("rate_limit_rps"),
            max_parallel_requests=config.get("max_parallel_requests"),
            max_retries=config.get("max_retries"),
            tokens_per_minute=config.get("tokens_per_minute"),
            query_instruction=config.get("query_instruction"),
        )

    def _embed_batch(self, texts: list[str], is_query: bool = False) -> list[list[float]]:
        """One /api/embed request for ``texts``.

        Unlike the deprecated /api/embeddings route (single ``prompt`` ->
        single ``embedding``), /api/embed accepts a batch via ``input`` and
        returns a list under ``embeddings``. The base class now owns splitting
        the caller's full input into ``request_batch_size`` windows so no
        single request has to cover an unbounded amount of GPU work (#423);
        this issues exactly one request for whatever window it is given.
        """
        try:
            import requests
        except ImportError:
            raise ImportError("requests package is required for Ollama embeddings")

        response = requests.post(
            f"{self.base_url}/api/embed",
            json={"model": self.model_name, "input": texts},
            timeout=self.timeout,
        )
        response.raise_for_status()
        data = response.json()
        vectors = data.get("embeddings")
        if vectors is None:
            raise ValueError(
                f"Ollama /api/embed returned no 'embeddings' field: {data}"
            )
        if len(vectors) != len(texts):
            raise ValueError(
                f"Ollama /api/embed returned {len(vectors)} embeddings for "
                f"{len(texts)} inputs"
            )
        return vectors

    def _classify_error(self, exc: Exception) -> tuple[bool, float | None]:
        """Retry connection hiccups and throttled/server-side failures.

        A local server may still be loading the model into memory, which
        shows up as a connection error or timeout rather than an HTTP status;
        both are worth a retry. No reliable Retry-After is available either
        way.
        """
        try:
            import requests
        except ImportError:
            return False, None

        if isinstance(exc, (requests.exceptions.ConnectionError, requests.exceptions.Timeout)):
            return True, None
        if isinstance(exc, requests.exceptions.HTTPError):
            status = getattr(exc.response, "status_code", None)
            if status == 429 or (status is not None and status >= 500):
                return True, None
        return False, None

    def _unreachable_reason(self, exc: Exception) -> str | None:
        """Connection errors, timeouts, 401 and 403 mean "server unreachable".

        A 401 or 403 comes from a proxy in front of a remote Ollama server;
        Ollama itself does not authenticate.
        """
        try:
            import requests
        except ImportError:
            return None

        if isinstance(exc, requests.exceptions.Timeout):
            return "timed out"
        if isinstance(exc, requests.exceptions.ConnectionError):
            return "connection failed"
        if isinstance(exc, requests.exceptions.HTTPError):
            status = getattr(exc.response, "status_code", None)
            if status in (401, 403):
                return f"HTTP {status}"
        return None
