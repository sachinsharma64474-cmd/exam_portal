"""Unit tests for paper verification + research agent pure logic.
Run: .venv/Scripts/python -m pytest tests/ -v   (or python tests/run_tests.py)
"""
import sys, os
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app.services.paper_verify import detect_exam_year, EXAM_PATTERNS
from app.services.research import _classify, _detect_exam, _extract_year


def test_detect_patwari():
    exam, year = detect_exam_year("MP Patwari exam 2021 question paper solved")
    assert exam == "MP Patwari"
    assert year == 2021


def test_detect_police():
    exam, _ = detect_exam_year("MP Police Constable previous year paper")
    assert exam == "MP Police"


def test_detect_hindi_patwari():
    exam, _ = detect_exam_year("एमपी पटवारी परीक्षा का प्रश्न पत्र")
    assert exam == "MP Patwari"


def test_detect_no_match():
    exam, year = detect_exam_year("random cooking recipe blog post")
    assert exam is None
    assert year is None


def test_year_picks_max():
    _, year = detect_exam_year("papers from 2019 and 2023 and 2021")
    assert year == 2023


def test_classify_pyq():
    assert _classify("MP Patwari PYQ 2020", "https://x.com/paper") == "pyq"


def test_classify_notification():
    assert _classify("New recruitment notification out", "https://x.com/n") == "notification"


def test_classify_syllabus():
    assert _classify("Exam syllabus pattern released", "https://x.com/s") == "syllabus"


def test_detect_exam_research():
    assert _detect_exam("SSC CGL notification 2025") is not None
    assert _detect_exam("cooking tips") is None


def test_extract_year():
    assert _extract_year("admit card 2024 released") == 2024
    assert _extract_year("no year here") is None


if __name__ == "__main__":
    fns = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    passed = failed = 0
    for fn in fns:
        try:
            fn(); passed += 1; print(f"PASS {fn.__name__}")
        except AssertionError as e:
            failed += 1; print(f"FAIL {fn.__name__}: {e}")
    print(f"\n{passed} passed, {failed} failed")
    sys.exit(1 if failed else 0)
