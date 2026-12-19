"""Unit tests for chapter-wise notes: detection, syllabus mapping, status, snippets.
Run: python -m pytest tests/test_chapters.py -v
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app.services import chapters as chapters_service
from app.routers.documents import _note_key, _content_snippet, _page_window, _chapter_note_status


def _pages(*texts):
    return [{"page_number": i + 1, "text_content": t, "ocr_used": False} for i, t in enumerate(texts)]


# ---------- detect_chapters ----------

def test_detect_chapters_finds_headings():
    pages = _pages(
        "Preface\nSome intro text",
        "Chapter 1: Indian Geography\nThe land forms of India...",
        "more text about geography",
        "Chapter 2: History of MP\nThe freedom struggle...",
        "more history text",
    )
    chs = chapters_service.detect_chapters(pages)
    assert len(chs) == 2
    assert chs[0]["title"] == "Indian Geography"
    assert chs[0]["start_page"] == 2
    assert chs[0]["end_page"] == 3
    assert chs[1]["title"] == "History of MP"
    assert chs[1]["start_page"] == 4
    assert chs[1]["end_page"] == 5


def test_detect_chapters_hindi_heading():
    pages = _pages("अध्याय 1: परिचय\ncontent here", "अध्याय 2: इतिहास\nmore")
    chs = chapters_service.detect_chapters(pages)
    assert len(chs) == 2
    assert chs[0]["chapter_index"] == 1


def test_detect_chapters_full_book_fallback():
    pages = _pages("just some text", "more text", "even more")
    chs = chapters_service.detect_chapters(pages)
    assert len(chs) == 1
    assert chs[0]["title"] == "Full Book"
    assert chs[0]["start_page"] == 1
    assert chs[0]["end_page"] == 3


def test_detect_chapters_ignores_front_matter():
    pages = _pages("Contents\nlist of chapters", "Index\nA to Z", "Chapter 1: Real Chapter\nbody")
    chs = chapters_service.detect_chapters(pages)
    titles = [c["title"] for c in chs]
    assert "Real Chapter" in titles
    assert not any("Contents" in t or "Index" in t for t in titles)


# ---------- syllabus mapping ----------

SYLLABUS = {
    "subjects": [
        {"name": "Geography", "topics": ["Physical Geography of India", "Climatology", "Oceanography"]},
        {"name": "History", "topics": ["Modern History of India"]},
    ]
}


def test_syllabus_topics_flattens_subjects():
    topics = chapters_service.syllabus_topics(SYLLABUS)
    assert "Physical Geography of India" in topics
    assert len(topics) == 4


def test_syllabus_map_matches_and_uncovered():
    chs = [
        {"id": "a", "title": "Physical Geography", "topics": ["climatology", "monsoon"]},
        {"id": "b", "title": "Unrelated Chapter", "topics": []},
    ]
    mapped = chapters_service.syllabus_map(chs, SYLLABUS)
    assert mapped["complete_coverage"] is False
    assert mapped["coverage_scope"] == "chapter_title_and_topic_match_only"
    # "Physical Geography of India" ~ "Physical Geography" + climatology topic match
    assert len(mapped["matched_topics"]) >= 1
    assert len(mapped["uncovered_topics"]) >= 1
    a = next(c for c in chs if c["id"] == "a")
    assert a["syllabus_match"]["coverage"] == "matched"
    b = next(c for c in chs if c["id"] == "b")
    assert b["syllabus_match"]["coverage"] == "none"


def test_syllabus_map_no_syllabus_is_unknown():
    chs = [{"id": "a", "title": "Anything", "topics": []}]
    out = chapters_service.syllabus_map(chs, {})
    assert out["matched_topics"] == []
    assert out["complete_coverage"] is False
    assert chs[0]["syllabus_match"]["coverage"] == "unknown"


def test_topic_match_requires_evidence():
    ch = {"title": "General Studies", "topics": ["history"]}
    # one shared generic token must not count as coverage
    assert not chapters_service._topic_matches_chapter("Modern History of India", ch)


# ---------- note key / status ----------

def test_note_key_revision_vs_onepager():
    assert _note_key({"note_type": "revision", "title": "Complete Revision Notes"}) == "revision"
    assert _note_key({"note_type": "revision", "title": "One-Page Revision Sheet"}) == "onepager"
    assert _note_key({"note_type": "flashcards", "title": "Flashcards"}) == "flashcards"
    assert _note_key({"note_type": "mcq", "title": "Practice MCQs"}) == "mcq"


def test_chapter_note_status_marks_generated_and_pending():
    chapter = {"id": "ch1"}
    notes = [
        {"note_type": "short", "title": "Short", "book_chapter_id": "ch1"},
        {"note_type": "revision", "title": "One-Page Revision Sheet", "book_chapter_id": "ch1"},
    ]
    gens = [{"id": "g1", "book_chapter_id": "ch1", "status": "completed",
             "selected_outputs": ["short", "detailed", "mcq"]}]
    status = _chapter_note_status(chapter, notes, gens, "exam-1")
    assert status["note_status"]["short"] == "generated"
    assert status["note_status"]["onepager"] == "generated"
    assert status["note_status"]["revision"] == "pending"
    assert status["note_status"]["mcq"] == "pending"  # selected but gen completed w/o note? see below
    assert status["note_status"]["pyq"] == "available"
    assert status["latest_generation_id"] == "g1"


def test_chapter_note_status_processing_selected():
    chapter = {"id": "ch1"}
    gens = [{"id": "g2", "book_chapter_id": "ch1", "status": "processing",
             "selected_outputs": ["detailed"]}]
    status = _chapter_note_status(chapter, [], gens, None)
    assert status["note_status"]["detailed"] == "processing"
    assert status["note_status"]["short"] == "pending"
    assert status["note_status"]["pyq"] == "not_applicable"


# ---------- pagination & snippets ----------

def test_page_window_caps_page_size():
    assert _page_window(1, 500) == (0, 49)
    assert _page_window(3, 10) == (20, 29)
    assert _page_window(0, 10) == (0, 9)


def test_content_snippet_finds_query_in_nested_content():
    content = {"chapters": [{"heading": "Photosynthesis", "summary": "Process of making food"}]}
    snippet, location = _content_snippet(content, "photosynthesis")
    assert "Photosynthesis" in snippet
    assert location == "chapters[0].heading"


def test_content_snippet_empty_when_no_match():
    snippet, location = _content_snippet({"a": "b"}, "zzz")
    assert snippet == ""
    assert location == "content"
