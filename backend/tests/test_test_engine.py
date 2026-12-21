"""Unit tests for the hardened mock-test engine (pure helpers + validation)."""
from datetime import datetime, timedelta, timezone

import pytest
from pydantic import ValidationError

from app.routers.tests import (
    AnswerIn, SubmitIn, SUBMIT_GRACE,
    _attempt_deadline, _attempt_state, _valid_uuid,
)

NOW = datetime.now(timezone.utc)
TEST = {"duration_minutes": 60}


def _att(started_at, submitted_at=None):
    return {"started_at": started_at.isoformat(), "submitted_at": submitted_at}


def test_valid_uuid():
    assert _valid_uuid("123e4567-e89b-12d3-a456-426614174000")
    assert not _valid_uuid("my-attempts")
    assert not _valid_uuid("")
    assert not _valid_uuid(None)


def test_attempt_state_submitted():
    att = _att(NOW - timedelta(hours=2), submitted_at=NOW.isoformat())
    assert _attempt_state(att, TEST) == "submitted"


def test_attempt_state_in_progress():
    att = _att(NOW - timedelta(minutes=10))
    assert _attempt_state(att, TEST) == "in_progress"


def test_attempt_state_expired_after_deadline_plus_grace():
    att = _att(NOW - timedelta(minutes=61, seconds=SUBMIT_GRACE.total_seconds() + 1))
    assert _attempt_state(att, TEST) == "expired"


def test_attempt_deadline_uses_duration():
    att = _att(NOW)
    dl = _attempt_deadline(att, TEST)
    assert abs((dl - NOW).total_seconds() - 3600) < 5


def test_answer_validation_bounds():
    with pytest.raises(ValidationError):
        AnswerIn(question_id="q", selected_option=-1)
    with pytest.raises(ValidationError):
        AnswerIn(question_id="q", selected_option=11)
    with pytest.raises(ValidationError):
        AnswerIn(question_id="q", time_spent_seconds=-5)
    a = AnswerIn(question_id="q", selected_option=None, flagged=True)
    assert a.selected_option is None and a.flagged is True


def test_submit_payload_capped():
    with pytest.raises(ValidationError):
        SubmitIn(answers=[AnswerIn(question_id="q")] * 501)


def test_attempt_deadline_includes_admin_adjustment():
    from app.routers.tests import _attempt_deadline
    base = _att(NOW)
    dl = _attempt_deadline({**base, "time_adjustment_seconds": 600}, TEST)
    assert abs((dl - (NOW + timedelta(minutes=60, seconds=600))).total_seconds()) < 5
    dl2 = _attempt_deadline({**base, "time_adjustment_seconds": -300}, TEST)
    assert abs((dl2 - (NOW + timedelta(minutes=60, seconds=-300))).total_seconds()) < 5
