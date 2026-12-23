"""Gemini embedding function, backed by the google-genai SDK."""

import os
from typing import Any

from chromadb.utils.embedding_functions import register_embedding_function

from zotero_mcp.embeddings.base import RemoteEmbeddingFunction


@register_embedding_function
class GeminiEmbeddingFunction(RemoteEmbeddingFunction):
    """Custom Gemini embedding function for ChromaDB using google-genai.

    Registered under the name "gemini" so ChromaDB can rebuild it from a
    persisted collection's config (see OpenAIEmbeddingFunction for details).
    """

    V2_DOC_PREFIX = "Represent this document for retrieval:\n\n"
    V2_QUERY_PREFIX = "Represent this query for retrieval:\n\n"

    V2_PREFIX_TOKEN_BUDGET = 20

    max_input_tokens = 2000

    GEMINI_MAX_BATCH = 100
    default_request_batch_size = GEMINI_MAX_BATCH

    DEFAULT_TOKENS_PER_MINUTE = 950_000.0
    default_tokens_per_minute = DEFAULT_TOKENS_PER_MINUTE

    DEFAULT_MAX_PARALLEL_REQUESTS = 4
    max_parallel_requests_default = DEFAULT_MAX_PARALLEL_REQUESTS

    truncate_queries = True
    default_api_host = "generativelanguage.googleapis.com"

    def __init__(self, model_name: str = "gemini-embedding-001", api_key: str | None = None,
                 base_url: str | None = None, request_batch_size: int | None = None,
                 rate_limit_rps: float | None = None,
                 max_parallel_requests: int | None = None,
                 max_retries: int | None = None,
                 tokens_per_minute: float | None = None):
        if "gemini-embedding-2" in model_name:
            self.max_input_tokens = 8000 - self.V2_PREFIX_TOKEN_BUDGET
        self.api_key = api_key or os.getenv("GEMINI_API_KEY") or os.getenv("GOOGLE_API_KEY")
        if not self.api_key:
            raise ValueError("Gemini API key is required")

        self._init_common(
            model_name=model_name,
            base_url=base_url or os.getenv("GEMINI_BASE_URL"),
            request_batch_size=request_batch_size,
            rate_limit_rps=rate_limit_rps,
            max_parallel_requests=max_parallel_requests,
            max_retries=max_retries,
            tokens_per_minute=tokens_per_minute,
        )
        self.request_batch_size = min(self.request_batch_size, self.GEMINI_MAX_BATCH)

        try:
            from google import genai
            from google.genai import types
            client_kwargs = {"api_key": self.api_key}
            if self.base_url:
                http_options = types.HttpOptions(baseUrl=self.base_url)
                client_kwargs["http_options"] = http_options
            self.client = genai.Client(**client_kwargs)
            self.types = types
        except ImportError:
            raise ImportError("google-genai package is required for Gemini embeddings")

    @staticmethod
    def name() -> str:
        return "gemini"

    def get_config(self) -> dict[str, Any]:
        return {
            "model_name": self.model_name,
            "base_url": self.base_url,
            **self._common_config(),
        }

    @staticmethod
    def build_from_config(config: dict[str, Any]) -> "GeminiEmbeddingFunction":
        return GeminiEmbeddingFunction(
            model_name=config.get("model_name", "gemini-embedding-001"),
            api_key=config.get("api_key"),
            base_url=config.get("base_url"),
            request_batch_size=config.get("request_batch_size"),
            rate_limit_rps=config.get("rate_limit_rps"),
            max_parallel_requests=config.get("max_parallel_requests"),
            max_retries=config.get("max_retries"),
            tokens_per_minute=config.get("tokens_per_minute"),
        )

    def _is_v2(self) -> bool:
        return "gemini-embedding-2" in self.model_name

    def _prepare_document(self, text: str) -> str:
        """Prepend the v2 task-instruction prefix; identity for v1 models."""
        if self._is_v2():
            return f"{self.V2_DOC_PREFIX}{text}"
        return text

    def _prepare_query(self, text: str) -> str:
        """Prepend the v2 query prefix; identity for v1 models.

        Runs after the base class has already truncated (truncate_queries =
        True), reproducing the original single-string query method's
        truncate-then-prefix order.
        """
        if self._is_v2():
            return f"{self.V2_QUERY_PREFIX}{text}"
        return text

    def _embed_batch(self, texts: list[str], is_query: bool = False) -> list[list[float]]:
        """One embed_content request; the config argument depends on v1/v2 and task."""
        if self._is_v2():
            response = self.client.models.embed_content(
                model=self.model_name,
                contents=[self.types.Content(parts=[self.types.Part(text=t)]) for t in texts],
            )
        elif is_query:
            response = self.client.models.embed_content(
                model=self.model_name,
                contents=texts,
                config=self.types.EmbedContentConfig(
                    task_type="retrieval_query",
                ),
            )
        else:
            response = self.client.models.embed_content(
                model=self.model_name,
                contents=texts,
                config=self.types.EmbedContentConfig(
                    task_type="retrieval_document",
                    title="Zotero library document",
                ),
            )
        return [e.values for e in response.embeddings]

    def _classify_error(self, exc: Exception) -> tuple[bool, float | None]:
        """Retry rate limits (429) and server errors (5xx); no reliable Retry-After."""
        try:
            from google.genai import errors
        except ImportError:
            return False, None

        if not isinstance(exc, errors.APIError):
            return False, None
        code = getattr(exc, "code", None)
        if not isinstance(code, int):
            return False, None
        if code == 429 or code >= 500:
            return True, None
        return False, None

    def _unreachable_reason(self, exc: Exception) -> str | None:
        """Connection errors, timeouts, 401 and 403 mean "API unreachable".

        google-genai sends requests through httpx, or httpx2 when installed;
        their exception classes are separate, so both are checked.
        """
        import importlib

        for module_name in ("httpx", "httpx2"):
            try:
                module = importlib.import_module(module_name)
            except ImportError:
                continue
            if isinstance(exc, module.TimeoutException):
                return "timed out"
            if isinstance(exc, module.ConnectError):
                return "connection failed"
        try:
            from google.genai import errors
        except ImportError:
            return None
        code = getattr(exc, "code", None)
        if isinstance(exc, errors.APIError) and code in (401, 403):
            return f"HTTP {code}"
        return None
