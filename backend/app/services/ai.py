"""OpenAI helpers — all keys stay server-side."""
from openai import OpenAI
from app.config import get_settings

settings = get_settings()
_client = None


def client() -> OpenAI:
    global _client
    if _client is None:
        if not settings.openai_api_key:
            raise RuntimeError("OPENAI_API_KEY is not configured")
        _client = OpenAI(api_key=settings.openai_api_key)
    return _client


def embeddings_available() -> bool:
    return bool(settings.openai_api_key)


def embed(texts: list[str]) -> list[list[float]]:
    resp = client().embeddings.create(model=settings.embedding_model, input=texts)
    return [d.embedding for d in resp.data]


def chat(messages: list[dict], model: str | None = None, temperature: float = 0.4) -> str:
    resp = client().chat.completions.create(
        model=model or settings.openai_model,
        messages=messages,
        temperature=temperature,
    )
    return resp.choices[0].message.content or ""


def chat_json(messages: list[dict], model: str | None = None) -> str:
    resp = client().chat.completions.create(
        model=model or settings.openai_model,
        messages=messages,
        temperature=0.3,
        response_format={"type": "json_object"},
    )
    return resp.choices[0].message.content or "{}"
