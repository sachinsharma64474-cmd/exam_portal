"""Unit tests for the multi-provider AI layer (OpenAI primary + Gemini fallback).
Run: python -m pytest tests/test_ai_providers.py -v
"""
import os
import sys

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app.services import ai
from app.services import notes as notes_service


@pytest.fixture
def keys(monkeypatch):
    monkeypatch.setattr(ai.settings, "openai_api_key", "sk-test")
    monkeypatch.setattr(ai.settings, "gemini_api_key", "gm-test")
    monkeypatch.setattr(ai.settings, "ai_primary_provider", "openai")
    monkeypatch.setattr(ai.settings, "ai_fallback_enabled", True)
    monkeypatch.setattr(ai.settings, "ai_max_retries", 0)  # no retry sleeps in tests
    monkeypatch.setattr(ai.settings, "openai_model", "gpt-4o-mini")
    monkeypatch.setattr(ai.settings, "gemini_model", "gemini-2.5-flash")


def _ok(text):
    return lambda messages, model, temperature, json_mode: text


def _fail(provider, retryable=True, fallback=True):
    def fn(messages, model, temperature, json_mode):
        raise ai.ProviderError(provider, "boom", retryable=retryable, fallback=fallback)
    return fn


def _install(monkeypatch, openai_fn=None, gemini_fn=None):
    if openai_fn is not None:
        monkeypatch.setitem(ai._PROVIDERS, "openai", (openai_fn, lambda: "gpt-4o-mini"))
    if gemini_fn is not None:
        monkeypatch.setitem(ai._PROVIDERS, "gemini", (gemini_fn, lambda: "gemini-2.5-flash"))


MESSAGES = [{"role": "user", "content": "hi"}]


def test_openai_primary_success(keys, monkeypatch):
    _install(monkeypatch, openai_fn=_ok('{"ok": true}'),
             gemini_fn=_fail("gemini"))
    res = ai.chat_json_result(MESSAGES)
    assert res.provider == "openai"
    assert res.model == "gpt-4o-mini"
    assert res.text == '{"ok": true}'


def test_fallback_to_gemini_on_openai_failure(keys, monkeypatch):
    _install(monkeypatch, openai_fn=_fail("openai", retryable=True),
             gemini_fn=_ok('{"ok": "gemini"}'))
    res = ai.chat_json_result(MESSAGES)
    assert res.provider == "gemini"
    assert res.model == "gemini-2.5-flash"


def test_openai_unconfigured_uses_gemini(keys, monkeypatch):
    monkeypatch.setattr(ai.settings, "openai_api_key", "")
    _install(monkeypatch, openai_fn=_fail("openai"), gemini_fn=_ok("{}"))
    res = ai.chat_json_result(MESSAGES)
    assert res.provider == "gemini"


def test_gemini_unconfigured_uses_openai(keys, monkeypatch):
    monkeypatch.setattr(ai.settings, "gemini_api_key", "")
    _install(monkeypatch, openai_fn=_ok("{}"), gemini_fn=_fail("gemini"))
    res = ai.chat_json_result(MESSAGES)
    assert res.provider == "openai"


def test_both_providers_fail_raises(keys, monkeypatch):
    _install(monkeypatch, openai_fn=_fail("openai"), gemini_fn=_fail("gemini"))
    with pytest.raises(ai.AIError):
        ai.chat_json_result(MESSAGES)


def test_no_providers_configured(keys, monkeypatch):
    monkeypatch.setattr(ai.settings, "openai_api_key", "")
    monkeypatch.setattr(ai.settings, "gemini_api_key", "")
    with pytest.raises(ai.AIError):
        ai.chat_json_result(MESSAGES)


def test_no_fallback_on_bad_request(keys, monkeypatch):
    called = []

    def gemini_spy(messages, model, temperature, json_mode):
        called.append(True)
        return "{}"

    _install(monkeypatch,
             openai_fn=_fail("openai", retryable=False, fallback=False),
             gemini_fn=gemini_spy)
    with pytest.raises(ai.AIError):
        ai.chat_json_result(MESSAGES)
    assert not called, "Gemini must not be tried for non-fallback errors"


def test_gemini_primary_provider(keys, monkeypatch):
    monkeypatch.setattr(ai.settings, "ai_primary_provider", "gemini")
    _install(monkeypatch, openai_fn=_ok('{"o":1}'), gemini_fn=_ok('{"g":1}'))
    res = ai.chat_json_result(MESSAGES)
    assert res.provider == "gemini"


def test_fallback_disabled(keys, monkeypatch):
    monkeypatch.setattr(ai.settings, "ai_fallback_enabled", False)
    _install(monkeypatch, openai_fn=_fail("openai"), gemini_fn=_ok("{}"))
    with pytest.raises(ai.AIError):
        ai.chat_json_result(MESSAGES)


def test_retry_then_success(keys, monkeypatch):
    monkeypatch.setattr(ai.settings, "ai_max_retries", 2)
    calls = {"n": 0}

    def flaky(messages, model, temperature, json_mode):
        calls["n"] += 1
        if calls["n"] < 3:
            raise ai.ProviderError("openai", "timeout", retryable=True)
        return '{"ok": true}'

    _install(monkeypatch, openai_fn=flaky, gemini_fn=_fail("gemini"))
    res = ai.chat_json_result(MESSAGES)
    assert res.provider == "openai"
    assert calls["n"] == 3


def test_chat_available_and_embeddings(keys, monkeypatch):
    assert ai.chat_available()
    assert ai.embeddings_available()  # openai key set in fixture
    monkeypatch.setattr(ai.settings, "openai_api_key", "")
    assert ai.chat_available()        # gemini still configured
    assert not ai.embeddings_available()
    monkeypatch.setattr(ai.settings, "gemini_api_key", "")
    assert not ai.chat_available()


# ---------- notes builders ----------

def test_notes_builder_records_provider_meta(keys, monkeypatch):
    _install(monkeypatch, openai_fn=_ok(
        '{"title": "T", "chapters": [{"heading": "H", "summary": "s", "bullets": [], "key_facts": []}]}'))
    meta = {}
    out = notes_service.build_short_notes("some doc text", "en", meta_out=meta)
    assert out["title"] == "T"
    assert meta["provider"] == "openai"
    assert meta["model"] == "gpt-4o-mini"


def test_notes_builder_invalid_json_returns_raw(keys, monkeypatch):
    _install(monkeypatch, openai_fn=_ok("not json at all"))
    meta = {}
    out = notes_service.build_topics("doc", "en", meta_out=meta)
    assert out == {"raw": "not json at all"}
    assert meta["provider"] == "openai"
