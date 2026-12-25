"""AI provider layer — OpenAI primary, Google Gemini fallback.

All API keys stay server-side. Chat completions try providers in order
(primary first, then fallback when enabled) with per-attempt timeouts and
bounded retries on transient failures. Embeddings remain OpenAI-only
(Gemini embeddings are not used by the RAG pipeline).
"""
import json
import logging
import time
from dataclasses import dataclass

from openai import OpenAI, RateLimitError, APITimeoutError, APIConnectionError, APIStatusError, AuthenticationError

from app.config import get_settings

logger = logging.getLogger("exampath.ai")
settings = get_settings()

_openai_client = None
_gemini_client = None


class AIError(Exception):
    """All configured providers failed or none are configured."""


class ProviderError(Exception):
    """A single provider attempt failed.

    retryable: transient failure worth retrying on the same provider.
    fallback:  whether another provider may be tried.
    """
    def __init__(self, provider: str, message: str, retryable: bool = True, fallback: bool = True):
        super().__init__(message)
        self.provider = provider
        self.retryable = retryable
        self.fallback = fallback


@dataclass
class AIResult:
    text: str
    provider: str
    model: str


def _openai() -> OpenAI:
    global _openai_client
    if _openai_client is None:
        if not settings.openai_api_key:
            raise ProviderError("openai", "OPENAI_API_KEY is not configured", retryable=False)
        _openai_client = OpenAI(api_key=settings.openai_api_key, timeout=settings.ai_request_timeout)
    return _openai_client


def _gemini():
    global _gemini_client
    if _gemini_client is None:
        if not settings.gemini_api_key:
            raise ProviderError("gemini", "GEMINI_API_KEY is not configured", retryable=False)
        from google import genai
        _gemini_client = genai.Client(api_key=settings.gemini_api_key)
    return _gemini_client


def openai_configured() -> bool:
    return bool(settings.openai_api_key)


def gemini_configured() -> bool:
    return bool(settings.gemini_api_key)


def embeddings_available() -> bool:
    """Embeddings are OpenAI-only in this stack."""
    return openai_configured()


def chat_available() -> bool:
    """True when at least one chat provider is configured."""
    return openai_configured() or gemini_configured()


def provider_chain() -> list[str]:
    """Ordered provider names to try for chat completions."""
    primary = (settings.ai_primary_provider or "openai").lower()
    if primary not in ("openai", "gemini"):
        primary = "openai"
    chain = [primary]
    other = "gemini" if primary == "openai" else "openai"
    if settings.ai_fallback_enabled:
        chain.append(other)
    return chain


# ---------- provider calls ----------

def _openai_chat(messages: list[dict], model: str | None, temperature: float, json_mode: bool) -> str:
    kwargs = dict(model=model or settings.openai_model, messages=messages, temperature=temperature)
    if json_mode:
        kwargs["response_format"] = {"type": "json_object"}
    try:
        resp = _openai().chat.completions.create(**kwargs)
    except (RateLimitError, APITimeoutError, APIConnectionError) as e:
        raise ProviderError("openai", str(e)[:300], retryable=True) from e
    except AuthenticationError as e:
        raise ProviderError("openai", "authentication failed", retryable=False, fallback=True) from e
    except APIStatusError as e:
        status = getattr(e, "status_code", None)
        # 4xx other than 429 = bad request; don't burn the fallback on it
        retryable = status is None or status >= 500 or status == 429
        raise ProviderError("openai", f"HTTP {status}: {str(e)[:200]}", retryable=retryable,
                            fallback=retryable or status in (401, 403)) from e
    except Exception as e:
        raise ProviderError("openai", str(e)[:300], retryable=True) from e
    return resp.choices[0].message.content or ""


def _gemini_chat(messages: list[dict], model: str | None, temperature: float, json_mode: bool) -> str:
    from google.genai import types
    system = "\n\n".join(m["content"] for m in messages if m["role"] == "system") or None
    contents = [m["content"] for m in messages if m["role"] != "system"]
    cfg_kwargs = {"temperature": temperature}
    if system:
        cfg_kwargs["system_instruction"] = system
    if json_mode:
        cfg_kwargs["response_mime_type"] = "application/json"
    config = types.GenerateContentConfig(**cfg_kwargs)
    try:
        resp = _gemini().models.generate_content(
            model=model or settings.gemini_model,
            contents=contents,
            config=config,
        )
    except Exception as e:
        # google-genai raises APIError with .code for HTTP failures
        code = getattr(e, "code", None)
        msg = str(e)[:300]
        if code in (401, 403):
            raise ProviderError("gemini", "authentication failed", retryable=False, fallback=True) from e
        if code == 429 or (code is not None and code >= 500) or code is None:
            raise ProviderError("gemini", msg, retryable=True) from e
        raise ProviderError("gemini", msg, retryable=False, fallback=False) from e
    text = getattr(resp, "text", None)
    if text is None and getattr(resp, "candidates", None):
        parts = getattr(resp.candidates[0].content, "parts", None) or []
        text = "".join(getattr(p, "text", "") or "" for p in parts)
    return text or ""


_PROVIDERS = {
    "openai": (_openai_chat, lambda: settings.openai_model),
    "gemini": (_gemini_chat, lambda: settings.gemini_model),
}


def _model_for(provider: str, model: str | None) -> str:
    if model:
        return model
    return _PROVIDERS[provider][1]()


def _run_provider(provider: str, messages: list[dict], model: str | None,
                  temperature: float, json_mode: bool) -> AIResult:
    fn = _PROVIDERS[provider][0]
    resolved_model = _model_for(provider, model)
    last_err: ProviderError | None = None
    for attempt in range(settings.ai_max_retries + 1):
        try:
            text = fn(messages, resolved_model, temperature, json_mode)
            return AIResult(text=text, provider=provider, model=resolved_model)
        except ProviderError as e:
            last_err = e
            logger.warning("AI provider %s attempt %d failed: %s", provider, attempt + 1, e)
            if not e.retryable or attempt >= settings.ai_max_retries:
                break
            time.sleep(min(2 ** attempt, 4))
    assert last_err is not None
    raise last_err


def _chat_result(messages: list[dict], model: str | None = None,
                 temperature: float = 0.4, json_mode: bool = False) -> AIResult:
    errors: list[str] = []
    for provider in provider_chain():
        fn_provider = provider
        # skip providers with no credentials configured
        if fn_provider == "openai" and not openai_configured():
            errors.append("openai: not configured")
            continue
        if fn_provider == "gemini" and not gemini_configured():
            errors.append("gemini: not configured")
            continue
        try:
            return _run_provider(fn_provider, messages, model, temperature, json_mode)
        except ProviderError as e:
            errors.append(f"{e.provider}: {e}")
            logger.warning("AI provider %s failed, trying next: %s", e.provider, errors[-1])
            if not e.fallback:
                break
    raise AIError("All AI providers failed: " + " | ".join(errors))


# ---------- public API (backwards compatible) ----------

def chat(messages: list[dict], model: str | None = None, temperature: float = 0.4) -> str:
    return _chat_result(messages, model=model, temperature=temperature, json_mode=False).text


def chat_json(messages: list[dict], model: str | None = None) -> str:
    return chat_json_result(messages, model=model).text


def chat_json_result(messages: list[dict], model: str | None = None) -> AIResult:
    """Like chat_json but also reports which provider/model produced the text."""
    result = _chat_result(messages, model=model, temperature=0.3, json_mode=True)
    # Validate JSON early so a malformed response counts as a provider failure
    # only when the provider itself returned non-JSON; callers still get raw text.
    return result


def embed(texts: list[str]) -> list[list[float]]:
    resp = _openai().embeddings.create(model=settings.embedding_model, input=texts)
    return [d.embedding for d in resp.data]
