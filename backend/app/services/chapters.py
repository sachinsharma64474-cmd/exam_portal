"""Chapter detection from extracted PDF pages. Simple heuristic-based detection."""
import re
from typing import List, Dict, Any

HEADING_PATTERNS = [
    r"^(chapter|अध्याय)\s*\d+[:.\s]*(.+)$",
    r"^(\d+[\.\s]+.+)$",
    r"^(unit|इकाई)\s*\d+[:.\s]*(.+)$",
    r"^(section|खंड)\s*\d+[:.\s]*(.+)$",
]

IGNORE_PREFIXES = ["preface", "index", "contents", "bibliography", "references", "appendix", "प्रस्तावना", "विषयसूची", "संदर्भ"]


def detect_chapters(pages: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """
    Detect chapters from extracted pages.
    Returns list of {chapter_index, title, start_page, end_page, topics: []}.
    """
    chapters = []
    current_chapter = None

    for page in pages:
        page_num = page.get("page_number", 0)
        text = page.get("text_content", "")
        lines = [line.strip() for line in text.split("\n") if line.strip()]

        for line in lines:
            # Check if this line looks like a chapter heading
            matched = False
            title = None

            for pattern in HEADING_PATTERNS:
                m = re.match(pattern, line, re.IGNORECASE)
                if m:
                    title = m.group(2) if m.lastindex >= 2 else m.group(1)
                    matched = True
                    break

            if matched and title:
                # Ignore common non-chapter headings
                if any(prefix in title.lower() for prefix in IGNORE_PREFIXES):
                    continue

                # Finalize previous chapter
                if current_chapter:
                    current_chapter["end_page"] = page_num - 1
                    chapters.append(current_chapter)

                # Start new chapter
                current_chapter = {
                    "chapter_index": len(chapters) + 1,
                    "title": title,
                    "start_page": page_num,
                    "end_page": None,
                    "topics": [],
                }
                break

    # Finalize last chapter
    if current_chapter:
        current_chapter["end_page"] = pages[-1].get("page_number", 999) if pages else 999
        chapters.append(current_chapter)

    # If no chapters detected, create a single "full book" chapter
    if not chapters and pages:
        chapters.append({
            "chapter_index": 1,
            "title": "Full Book",
            "start_page": pages[0].get("page_number", 1),
            "end_page": pages[-1].get("page_number", 999) if pages else 999,
            "topics": [],
        })

    return chapters


def _norm_text(value: str) -> str:
    return " ".join(re.sub(r"[^\w\s]", " ", (value or "").lower(), flags=re.UNICODE).split())


def _tokens(value: str) -> set[str]:
    return {t for t in re.findall(r"[^\W_]+", _norm_text(value), flags=re.UNICODE) if len(t) > 1}


_STOPWORDS = {
    "the", "and", "for", "with", "from", "chapter", "unit", "section", "topic",
    "विषय", "अध्याय", "इकाई", "खंड", "के", "की", "का", "और", "में",
}


def _meaningful_tokens(value: str) -> set[str]:
    return {t for t in _tokens(value) if t not in _STOPWORDS}


def _topic_name(topic) -> str:
    if isinstance(topic, str):
        return topic.strip()
    if isinstance(topic, dict):
        return str(topic.get("name") or topic.get("topic") or topic.get("title") or "").strip()
    return str(topic or "").strip()


def syllabus_topics(syllabus: Dict[str, Any]) -> list[str]:
    topics: list[str] = []
    seen = set()
    for subject in (syllabus or {}).get("subjects", []) or []:
        for raw in subject.get("topics", []) or []:
            name = _topic_name(raw)
            key = _norm_text(name)
            if name and key and key not in seen:
                seen.add(key)
                topics.append(name)
    return topics


def _chapter_match_text(chapter: Dict[str, Any]) -> str:
    parts = [str(chapter.get("title") or "")]
    for topic in chapter.get("topics", []) or []:
        parts.append(_topic_name(topic))
    return " ".join(p for p in parts if p)


def _topic_matches_chapter(topic: str, chapter: Dict[str, Any]) -> bool:
    topic_norm = _norm_text(topic)
    chapter_norm = _norm_text(_chapter_match_text(chapter))
    if not topic_norm or not chapter_norm:
        return False
    if topic_norm == chapter_norm or topic_norm in chapter_norm or chapter_norm in topic_norm:
        return True

    topic_tokens = _meaningful_tokens(topic)
    chapter_tokens = _meaningful_tokens(_chapter_match_text(chapter))
    if not topic_tokens or not chapter_tokens:
        return False
    overlap = topic_tokens & chapter_tokens
    if not overlap:
        return False
    # Require evidence from most of the syllabus topic. This avoids claiming a
    # match from one generic shared word such as "history" or "science".
    return len(overlap) / len(topic_tokens) >= 0.6


def match_syllabus(chapters: List[Dict[str, Any]], syllabus: Dict[str, Any]) -> List[Dict[str, Any]]:
    """
    Match detected chapters against exam syllabus topics using conservative
    normalized phrase/token evidence. Returns chapters with syllabus_match.
    """
    topics = syllabus_topics(syllabus)
    for ch in chapters:
        if not topics:
            ch["syllabus_match"] = {"matched_topics": [], "coverage": "unknown"}
            continue
        matched = [topic for topic in topics if _topic_matches_chapter(topic, ch)]
        ch["syllabus_match"] = {
            "matched_topics": matched,
            "coverage": "matched" if matched else "none",
        }
    return chapters


def syllabus_map(chapters: List[Dict[str, Any]], syllabus: Dict[str, Any]) -> Dict[str, Any]:
    """Return per-chapter matches plus syllabus topics not evidenced in the book."""
    matched = match_syllabus(chapters, syllabus)
    topics = syllabus_topics(syllabus)
    covered = {
        _norm_text(topic)
        for ch in matched
        for topic in (ch.get("syllabus_match") or {}).get("matched_topics", [])
    }
    uncovered = [topic for topic in topics if _norm_text(topic) not in covered]
    matched_count = sum(1 for ch in matched if (ch.get("syllabus_match") or {}).get("coverage") == "matched")
    return {
        "topics": topics,
        "matched_topics": [t for t in topics if _norm_text(t) in covered],
        "uncovered_topics": uncovered,
        "matched_chapter_count": matched_count,
        "unmatched_chapter_count": len(matched) - matched_count,
        # Deliberately conservative: title/topic matching is evidence of possible
        # coverage, not proof that every syllabus requirement is fully covered.
        "coverage_scope": "chapter_title_and_topic_match_only",
        "complete_coverage": False,
    }
