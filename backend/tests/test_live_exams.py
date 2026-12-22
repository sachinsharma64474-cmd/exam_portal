"""Unit tests for government-style live/scheduled exam logic."""
from datetime import datetime, timedelta, timezone

from app.routers.tests import (
    _admit_card_no, _exam_mode, _exam_window_open,
)
from app.routers.live_exams import _exam_status

NOW = datetime.now(timezone.utc)


def _iso(dt):
    return dt.isoformat()


# ---------- _exam_mode ----------

def test_exam_mode_defaults_to_practice():
    assert _exam_mode({}) == "practice"
    assert _exam_mode({"exam_mode": "live"}) == "live"


# ---------- _exam_window_open ----------

def test_practice_always_open():
    assert _exam_window_open({"exam_mode": "practice"})
    assert _exam_window_open({})


def test_scheduled_window():
    t = {"exam_mode": "scheduled",
         "scheduled_start_at": _iso(NOW - timedelta(hours=1)),
         "scheduled_end_at": _iso(NOW + timedelta(hours=1))}
    assert _exam_window_open(t)
    future = {**t, "scheduled_start_at": _iso(NOW + timedelta(hours=1))}
    assert not _exam_window_open(future)
    past = {**t, "scheduled_end_at": _iso(NOW - timedelta(hours=1))}
    assert not _exam_window_open(past)


def test_scheduled_missing_times_closed():
    assert not _exam_window_open({"exam_mode": "scheduled"})


def test_live_window():
    t = {"exam_mode": "live",
         "live_started_at": _iso(NOW - timedelta(minutes=10)),
         "live_ended_at": _iso(NOW + timedelta(minutes=50)),
         "duration_minutes": 60}
    assert _exam_window_open(t)
    not_started = {"exam_mode": "live"}
    assert not _exam_window_open(not_started)
    ended = {**t, "live_ended_at": _iso(NOW - timedelta(minutes=1))}
    assert not _exam_window_open(ended)


def test_live_window_fallback_to_duration():
    t = {"exam_mode": "live",
         "live_started_at": _iso(NOW - timedelta(minutes=10)),
         "duration_minutes": 60}  # no live_ended_at -> start + duration
    assert _exam_window_open(t)


# ---------- _admit_card_no ----------

def test_admit_card_no_deterministic():
    a = _admit_card_no("123e4567-e89b-12d3-a456-426614174000", "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee")
    b = _admit_card_no("123e4567-e89b-12d3-a456-426614174000", "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee")
    assert a == b
    assert a.startswith("EP-")
    assert "-" in a[3:]


# ---------- _exam_status ----------

def test_status_scheduled_upcoming():
    t = {"exam_mode": "scheduled",
         "scheduled_start_at": _iso(NOW + timedelta(days=1)),
         "scheduled_end_at": _iso(NOW + timedelta(days=1, hours=2))}
    assert _exam_status(t) == "upcoming"


def test_status_scheduled_live():
    t = {"exam_mode": "scheduled",
         "scheduled_start_at": _iso(NOW - timedelta(hours=1)),
         "scheduled_end_at": _iso(NOW + timedelta(hours=1))}
    assert _exam_status(t) == "live"


def test_status_results_out():
    t = {"exam_mode": "live",
         "live_started_at": _iso(NOW - timedelta(hours=2)),
         "live_ended_at": _iso(NOW - timedelta(hours=1)),
         "results_declared_at": _iso(NOW)}
    assert _exam_status(t) == "results_out"


def test_status_live_not_started():
    t = {"exam_mode": "live", "is_published": True}
    assert _exam_status(t) == "upcoming"


def test_status_live_active():
    t = {"exam_mode": "live",
         "live_started_at": _iso(NOW - timedelta(minutes=5)),
         "duration_minutes": 60}
    assert _exam_status(t) == "live"


# ---------------------------------------------------------------------------
# Unauthorized access — auth dependency must reject missing/invalid tokens
# ---------------------------------------------------------------------------


def test_get_user_id_rejects_missing_and_invalid_token():
    import pytest
    from fastapi import HTTPException
    from app.deps import get_user_id

    # No bearer token -> 401
    with pytest.raises(HTTPException) as e:
        get_user_id("")
    assert e.value.status_code == 401

    with pytest.raises(HTTPException) as e:
        get_user_id("Basic abc")
    assert e.value.status_code == 401

    # Garbage bearer token -> 401 (Supabase verify fails or is unconfigured)
    with pytest.raises(HTTPException) as e:
        get_user_id("Bearer garbage-token")
    assert e.value.status_code == 401


def test_timer_endpoints_require_super_admin():
    """Timer endpoints must call _require_super_admin (role='admin' only,
    content_manager blocked) before mutating deadlines."""
    import inspect
    from app.routers import live_exams

    for name in ["adjust_attempt_time", "adjust_exam_window"]:
        src = inspect.getsource(getattr(live_exams, name))
        assert "_require_super_admin" in src, f"{name} missing admin check"


# ---------------------------------------------------------------------------
# Phase 8 — admin ops endpoints: admin-only wiring
# ---------------------------------------------------------------------------


def test_admin_ops_endpoints_exist_and_require_admin():
    import inspect
    from fastapi import Depends
    from app.routers import admin_ops

    expected = [
        "list_batches", "create_batch", "update_batch", "delete_batch",
        "assign_students", "monitor_exam", "list_students",
        "student_overview", "export_students", "export_exam_results",
    ]
    for name in expected:
        fn = getattr(admin_ops, name, None)
        assert fn is not None, f"missing endpoint {name}"
        from fastapi.params import Depends as DependsParam
        deps = [p.default.dependency for p in inspect.signature(fn).parameters.values()
                if isinstance(p.default, DependsParam)]
        assert admin_ops._admin in deps, f"{name} missing admin dependency"


# ---------------------------------------------------------------------------
# Phase 8 hardening — _admin must reject content_manager and students
# ---------------------------------------------------------------------------


class _FakeTable:
    def __init__(self, rows):
        self._rows = rows

    def select(self, *a, **k):
        return self

    def eq(self, *a, **k):
        return self

    def execute(self):
        class R:
            pass
        r = R()
        r.data = self._rows
        return r


class _FakeSupabase:
    def __init__(self, roles):
        self._roles = roles

    def table(self, name):
        assert name == "user_roles"
        return _FakeTable([{"role": r} for r in self._roles])


def test_admin_ops_admin_role_accepted():
    from fastapi import HTTPException
    from app.routers import admin_ops
    uid = admin_ops._admin(supabase=_FakeSupabase(["admin"]), user_id="u1")
    assert uid == "u1"


def test_admin_ops_content_manager_rejected():
    import pytest
    from fastapi import HTTPException
    from app.routers import admin_ops
    with pytest.raises(HTTPException) as ei:
        admin_ops._admin(supabase=_FakeSupabase(["content_manager"]), user_id="u2")
    assert ei.value.status_code == 403


def test_admin_ops_student_rejected():
    import pytest
    from fastapi import HTTPException
    from app.routers import admin_ops
    with pytest.raises(HTTPException) as ei:
        admin_ops._admin(supabase=_FakeSupabase([]), user_id="u3")
    assert ei.value.status_code == 403
