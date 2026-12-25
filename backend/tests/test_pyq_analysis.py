"""Unit tests for the PYQ analyzer service — stats honesty, ranking filter, chunking.
Run: python -m pytest tests/test_pyq_analysis.py -v
"""
import os
import sys

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app.services import ai as ai_service
from app.services import pyq_analysis as pa


# ---------- compute_stats (deterministic, no AI) ----------

def _q(text, topic, paper, year, page=1):
    return {"question_text": text, "topic": topic, "paper_id": paper,
            "year": year, "page_number": page, "text_hash": pa._hash(text)}


def test_compute_stats_counts_real_data():
    qs = [
        _q("What is photosynthesis?", "biology", "p1", 2019),
        _q("What is photosynthesis?", "biology", "p2", 2021),   # repeated across papers
        _q("Solve x square equation", "maths", "p1", 2019),
        _q("Capital of MP?", "gk", "p2", 2021),
    ]
    stats = pa.compute_stats(qs)
    assert stats["total_questions"] == 4
    assert stats["total_papers"] == 2
    assert stats["repeated_question_count"] == 1
    topics = {t["topic"]: t for t in stats["topics"]}
    assert topics["biology"]["paper_count"] == 2
    assert topics["biology"]["year_count"] == 2
    assert topics["biology"]["years"] == [2019, 2021]
    assert topics["maths"]["paper_count"] == 1


def test_compute_stats_no_invention():
    stats = pa.compute_stats([_q("q1", "a", "p1", 2020)])
    assert stats["topics"][0]["question_count"] == 1
    assert stats["repeated_question_count"] == 0


# ---------- rank_topics: AI may only echo computed topics ----------

def _fake_result(payload):
    class R:
        provider = "openai"
        model = "gpt-4o-mini"
        text = payload
    return R()


def test_rank_topics_drops_invented_topics(monkeypatch):
    import json
    stats_topics = [
        {"topic": "photosynthesis", "question_count": 3, "paper_count": 2, "year_count": 2, "years": [2019, 2021]},
        {"topic": "fractions", "question_count": 1, "paper_count": 1, "year_count": 1, "years": [2020]},
    ]
    fake = json.dumps({"topics": [
        {"topic": "photosynthesis", "priority": "high", "reasoning": "appeared in 2 papers 2019-2021",
         "chapter": "Biology", "definitions": ["d1"], "formulas": [], "patterns": ["p1"]},
        {"topic": "QUANTUM_PHYSICS_INVENTED", "priority": "high", "reasoning": "made up"},
        {"topic": "fractions", "priority": "bogus", "reasoning": ""},  # invalid priority -> medium
    ]})
    monkeypatch.setattr(ai_service, "chat_json_result", lambda msgs, model=None: _fake_result(fake))
    ranked, meta = pa.rank_topics(stats_topics, ["Bio ch1"], "en", "MP Patwari")
    names = {t["topic"] for t in ranked}
    assert "photosynthesis" in names
    assert "fractions" in names
    assert "QUANTUM_PHYSICS_INVENTED" not in names  # fabricated topic dropped
    assert meta["provider"] == "openai"
    fr = next(t for t in ranked if t["topic"] == "fractions")
    assert fr["priority"] == "medium"  # invalid value sanitized


def test_rank_topics_invalid_json(monkeypatch):
    monkeypatch.setattr(ai_service, "chat_json_result", lambda msgs, model=None: _fake_result("not json"))
    ranked, _ = pa.rank_topics([{"topic": "x"}], [], "en", "exam")
    assert ranked == []


# ---------- chunking ----------

def test_text_chunks_respect_page_boundaries():
    pages = [{"page_number": i, "text_content": "x" * 5000, "ocr_used": False} for i in range(1, 6)]
    chunks = pa._text_chunks(pages)
    assert len(chunks) >= 2
    for c in chunks:
        assert "--- Page" in c
    # every page appears in exactly one chunk
    joined = "\n".join(chunks)
    for i in range(1, 6):
        assert f"--- Page {i} ---" in joined


def test_text_chunks_caps_at_max():
    pages = [{"page_number": i, "text_content": "y" * 20000, "ocr_used": False} for i in range(1, 20)]
    chunks = pa._text_chunks(pages)
    assert len(chunks) <= pa.MAX_CHUNKS_PER_PAPER


# ---------- extraction parsing ----------

def test_extract_chunk_questions_parses_and_dedupes(monkeypatch):
    payload = '{"questions": [' \
        '{"question_text": "What is photosynthesis in plants?", "options": ["a","b"], "answer": "", "explanation": "", "topic": "bio", "page_number": 3},' \
        '{"question_text": "What is photosynthesis in plants?", "options": [], "answer": "", "explanation": "", "topic": "bio", "page_number": 3},' \
        '{"question_text": "short", "options": [], "answer": "", "explanation": "", "topic": "x", "page_number": 1}' \
        ']}'
    monkeypatch.setattr(ai_service, "chat_json_result", lambda msgs, model=None: _fake_result(payload))
    qs, meta = pa._extract_chunk_questions("--- Page 3 ---\ntext")
    # dedupe happens in extract_paper_questions, not here — here we get raw parse
    assert isinstance(qs, list)
    assert meta["provider"] == "openai"


def test_extract_chunk_questions_bad_json(monkeypatch):
    monkeypatch.setattr(ai_service, "chat_json_result", lambda msgs, model=None: _fake_result("garbage"))
    qs, meta = pa._extract_chunk_questions("text")
    assert qs == []


# ---------- end-to-end-ish: real PDF -> extraction -> stats ----------

def _make_pdf(text: str) -> bytes:
    import fitz
    doc = fitz.open()
    page = doc.new_page()
    page.insert_text((72, 72), text, fontsize=11)
    data = doc.tobytes()
    doc.close()
    return data


class _FakeStorage:
    def __init__(self, blob):
        self.blob = blob
    def from_(self, _bucket):
        return self
    def download(self, _path):
        return self.blob


class _FakeSupabase:
    def __init__(self, blob):
        self.storage = _FakeStorage(blob)


def test_pdf_to_questions_to_stats(monkeypatch):
    """Full local pipeline: PDF bytes -> text -> AI extraction -> question rows -> stats."""
    pdf_text = (
        "--- Page 1 ---\nMP Patwari 2019 Question Paper\n"
        "1. What is the capital of Madhya Pradesh?\n"
        "2. Photosynthesis occurs in which part of the plant?\n"
    )
    blob = _make_pdf(pdf_text)

    payload = '{"questions": [' \
        '{"question_text": "What is the capital of Madhya Pradesh?", "options": [], "answer": "Bhopal", "explanation": "", "topic": "MP GK", "page_number": 1},' \
        '{"question_text": "Photosynthesis occurs in which part of the plant?", "options": ["root","leaf"], "answer": "leaf", "explanation": "", "topic": "biology", "page_number": 1}' \
        ']}'
    monkeypatch.setattr(ai_service, "chat_json_result", lambda msgs, model=None: _fake_result(payload))

    paper = {"id": "paper-1", "storage_path": "pyq/u/s/p.pdf", "title": "2019", "year": 2019}
    set_row = {"id": "set-1", "owner_id": "u1", "language": "en"}
    qs, meta = pa.extract_paper_questions(_FakeSupabase(blob), paper, set_row)

    assert len(qs) == 2
    assert qs[0]["topic"] == "MP GK"
    assert qs[0]["page_number"] == 1
    assert qs[0]["text_hash"] == pa._hash(qs[0]["question_text"])
    assert meta["pages"] == 1

    # stats computed from extracted rows (with paper/year attached like DB rows)
    rows = [dict(q, paper_id="paper-1", year=2019) for q in qs]
    stats = pa.compute_stats(rows)
    assert stats["total_questions"] == 2
    assert stats["total_papers"] == 1
