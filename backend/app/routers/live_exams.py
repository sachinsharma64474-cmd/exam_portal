"""Government-exam style live/scheduled exams.

Admin: create/manage exams, schedule them, start/end live exams, declare results.
Student: browse upcoming exams, view admit card + instructions, start within window.

Window enforcement is ALSO applied inside tests.py start_attempt (defense in
depth) — this router is the primary management surface.
"""
import uuid
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Header
from pydantic import BaseModel, Field
from supabase import Client

from app.deps import get_supabase, get_user_id, rate_limit_user
from app.routers.admin import require_admin
from app.routers.tests import _admit_card_no, _exam_window_open, _exam_mode, _now, _parse_ts, _valid_uuid

router = APIRouter(tags=["live-exams"])

TEST_COLS = (
    "id,title,description,test_type,duration_minutes,total_marks,negative_marking,"
    "is_premium,is_published,exam_id,created_at,exam_mode,scheduled_start_at,"
    "scheduled_end_at,live_started_at,live_ended_at,instructions,sections,"
    "results_declared_at"
)

EXAM_MODES = {"practice", "scheduled", "live"}


# ---------------- helpers ----------------

def _exam_status(t: dict) -> str:
    """Derived status for UI: upcoming | live | ended | results_out."""
    mode = _exam_mode(t)
    if mode == "practice":
        return "practice"
    now = _now()
    if t.get("results_declared_at"):
        return "results_out"
    if mode == "scheduled":
        s, e = t.get("scheduled_start_at"), t.get("scheduled_end_at")
        if s and _parse_ts(s) <= now <= (_parse_ts(e) if e else _parse_ts(s) + timedelta(days=1)):
            return "live"
        return "upcoming" if (not s or _parse_ts(s) > now) else "ended"
    # live mode
    if t.get("live_started_at") and not t.get("live_ended_at"):
        end = _parse_ts(t["live_started_at"]) + timedelta(minutes=max(int(t.get("duration_minutes") or 60), 1))
        return "live" if now <= end else "ended"
    if t.get("live_started_at"):
        return "live" if now <= _parse_ts(t["live_ended_at"]) else "ended"
    return "upcoming"  # created but admin hasn't pressed Start yet


def _serialize_exam(t: dict) -> dict:
    return {**t, "status": _exam_status(t)}


# ---------------- admin: exam management ----------------

@router.get("/api/admin/exams")
def admin_list_exams(supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    require_admin(supabase, user_id)
    res = supabase.table("mock_tests").select(TEST_COLS).order("created_at", desc=True).limit(200).execute()
    exams = [_serialize_exam(t) for t in res.data or []]
    # attach question + attempt counts
    for e in exams:
        e["question_count"] = supabase.table("mock_test_questions").select("id", count="exact") \
            .eq("test_id", e["id"]).execute().count or 0
        e["attempt_count"] = supabase.table("test_attempts").select("id", count="exact") \
            .eq("test_id", e["id"]).execute().count or 0
    return {"exams": exams}


class SectionIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    marks: float = Field(default=0, ge=0)
    duration_minutes: int = Field(default=0, ge=0)


class ExamIn(BaseModel):
    title: str = Field(min_length=3, max_length=200)
    description: str | None = None
    exam_id: str | None = None
    duration_minutes: int = Field(default=60, ge=5, le=600)
    negative_marking: float = Field(default=0, ge=0)
    is_premium: bool = False
    is_published: bool = False
    exam_mode: str = Field(default="practice")
    scheduled_start_at: str | None = None
    scheduled_end_at: str | None = None
    instructions: str | None = None
    sections: list[SectionIn] = []


class ExamPatch(BaseModel):
    title: str | None = None
    description: str | None = None
    duration_minutes: int | None = Field(default=None, ge=5, le=600)
    negative_marking: float | None = Field(default=None, ge=0)
    is_premium: bool | None = None
    is_published: bool | None = None
    exam_mode: str | None = None
    scheduled_start_at: str | None = None
    scheduled_end_at: str | None = None
    instructions: str | None = None
    sections: list[SectionIn] | None = None
    live_started_at: str | None = None
    live_ended_at: str | None = None
    results_declared_at: str | None = None


def _validate_exam_payload(mode: str | None, start: str | None, end: str | None):
    if mode is not None and mode not in EXAM_MODES:
        raise HTTPException(400, f"exam_mode must be one of {sorted(EXAM_MODES)}")
    if mode == "scheduled":
        if not start or not end:
            raise HTTPException(400, "Scheduled exams need scheduled_start_at and scheduled_end_at")
        try:
            if _parse_ts(end) <= _parse_ts(start):
                raise HTTPException(400, "scheduled_end_at must be after scheduled_start_at")
        except ValueError:
            raise HTTPException(400, "Invalid datetime format — use ISO 8601")


@router.post("/api/admin/exams")
def create_exam(payload: ExamIn, supabase: Client = Depends(get_supabase),
                user_id: str = Depends(get_user_id)):
    require_admin(supabase, user_id)
    _validate_exam_payload(payload.exam_mode, payload.scheduled_start_at, payload.scheduled_end_at)
    row = payload.model_dump()
    row["sections"] = [s.model_dump() for s in payload.sections]
    if payload.exam_id and _valid_uuid(payload.exam_id):
        row["exam_id"] = payload.exam_id
    else:
        row.pop("exam_id", None)
    res = supabase.table("mock_tests").insert(row).execute()
    if not res.data:
        raise HTTPException(500, "Could not create exam")
    supabase.table("admin_activity").insert({
        "admin_id": user_id, "action": "create_exam",
        "entity_type": "mock_test", "entity_id": res.data[0]["id"],
    }).execute()
    return res.data[0]


@router.patch("/api/admin/exams/{test_id}")
def update_exam(test_id: str, payload: ExamPatch, supabase: Client = Depends(get_supabase),
                user_id: str = Depends(get_user_id)):
    require_admin(supabase, user_id)
    if not _valid_uuid(test_id):
        raise HTTPException(404, "Exam not found")
    updates = {k: v for k, v in payload.model_dump(exclude_unset=True).items() if v is not None or k in (
        "description", "instructions", "scheduled_start_at", "scheduled_end_at",
        "live_started_at", "live_ended_at", "results_declared_at")}
    if "sections" in updates and updates["sections"] is not None:
        updates["sections"] = [SectionIn(**s).model_dump() for s in updates["sections"]]
    if updates.get("exam_mode"):
        _validate_exam_payload(updates["exam_mode"],
                               updates.get("scheduled_start_at"),
                               updates.get("scheduled_end_at"))
    if not updates:
        raise HTTPException(400, "Nothing to update")
    res = supabase.table("mock_tests").update(updates).eq("id", test_id).execute()
    if not res.data:
        raise HTTPException(404, "Exam not found")
    return res.data[0]


class QuestionBulkIn(BaseModel):
    question_text: str = Field(min_length=3, max_length=4000)
    options: list[str] = Field(min_length=2, max_length=6)
    correct_option: int = Field(ge=0, le=5)
    explanation: str | None = None
    marks: float = Field(default=1, ge=0)
    section: str | None = None
    order_index: int | None = None


@router.post("/api/admin/exams/{test_id}/questions")
def add_exam_questions(test_id: str, payload: list[QuestionBulkIn] | QuestionBulkIn,
                       supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    require_admin(supabase, user_id)
    if not _valid_uuid(test_id):
        raise HTTPException(404, "Exam not found")
    test = supabase.table("mock_tests").select("id").eq("id", test_id).execute()
    if not test.data:
        raise HTTPException(404, "Exam not found")
    items = payload if isinstance(payload, list) else [payload]
    if len(items) > 500:
        raise HTTPException(400, "Max 500 questions per request")
    # next order_index per section-agnostic global ordering
    existing = supabase.table("mock_test_questions").select("order_index") \
        .eq("test_id", test_id).order("order_index", desc=True).limit(1).execute()
    next_idx = (existing.data[0]["order_index"] + 1) if existing.data else 0
    rows = []
    for i, q in enumerate(items):
        if q.correct_option >= len(q.options):
            raise HTTPException(400, f"correct_option out of range for: {q.question_text[:40]}")
        rows.append({
            "test_id": test_id,
            "question_text": q.question_text,
            "options": q.options,
            "correct_option": q.correct_option,
            "explanation": q.explanation,
            "marks": q.marks,
            "section": q.section,
            "order_index": q.order_index if q.order_index is not None else next_idx + i,
        })
    res = supabase.table("mock_test_questions").insert(rows).execute()
    supabase.table("admin_activity").insert({
        "admin_id": user_id, "action": "add_exam_questions",
        "entity_type": "mock_test", "entity_id": test_id,
    }).execute()
    return {"inserted": len(res.data or [])}


@router.delete("/api/admin/exams/{test_id}/questions/{question_id}")
def delete_exam_question(test_id: str, question_id: str,
                         supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    require_admin(supabase, user_id)
    supabase.table("mock_test_questions").delete().eq("id", question_id).eq("test_id", test_id).execute()
    return {"deleted": True}


@router.post("/api/admin/exams/{test_id}/start")
def start_live_exam(test_id: str, supabase: Client = Depends(get_supabase),
                    user_id: str = Depends(get_user_id)):
    """Admin 'Start Exam' — opens the live window immediately."""
    require_admin(supabase, user_id)
    if not _valid_uuid(test_id):
        raise HTTPException(404, "Exam not found")
    now = _now()
    exam = supabase.table("mock_tests").select("id,exam_mode,duration_minutes,live_started_at,live_ended_at") \
        .eq("id", test_id).execute()
    if not exam.data:
        raise HTTPException(404, "Exam not found")
    t = exam.data[0]
    if _exam_mode(t) != "live":
        raise HTTPException(400, "Only exams with exam_mode='live' can be started this way")
    if t.get("live_started_at") and not t.get("live_ended_at"):
        raise HTTPException(400, "Exam already live — end it first or it will auto-close at duration")
    duration = max(int(t.get("duration_minutes") or 60), 1)
    res = supabase.table("mock_tests").update({
        "live_started_at": now.isoformat(),
        "live_ended_at": (now + timedelta(minutes=duration)).isoformat(),
        "is_published": True,  # live exams must be visible to students
    }).eq("id", test_id).execute()
    supabase.table("admin_activity").insert({
        "admin_id": user_id, "action": "start_live_exam",
        "entity_type": "mock_test", "entity_id": test_id,
    }).execute()
    return {"live_started_at": now.isoformat(), "live_ended_at": res.data[0].get("live_ended_at") if res.data else None}


@router.post("/api/admin/exams/{test_id}/end")
def end_live_exam(test_id: str, supabase: Client = Depends(get_supabase),
                  user_id: str = Depends(get_user_id)):
    require_admin(supabase, user_id)
    if not _valid_uuid(test_id):
        raise HTTPException(404, "Exam not found")
    now = _now().isoformat()
    res = supabase.table("mock_tests").update({"live_ended_at": now}).eq("id", test_id).execute()
    if not res.data:
        raise HTTPException(404, "Exam not found")
    return {"live_ended_at": now}


@router.post("/api/admin/exams/{test_id}/declare-results")
def declare_results(test_id: str, supabase: Client = Depends(get_supabase),
                    user_id: str = Depends(get_user_id)):
    """Admin declares results — students can now see scores."""
    require_admin(supabase, user_id)
    if not _valid_uuid(test_id):
        raise HTTPException(404, "Exam not found")
    now = _now().isoformat()
    res = supabase.table("mock_tests").update({"results_declared_at": now}).eq("id", test_id).execute()
    if not res.data:
        raise HTTPException(404, "Exam not found")
    supabase.table("admin_activity").insert({
        "admin_id": user_id, "action": "declare_exam_results",
        "entity_type": "mock_test", "entity_id": test_id,
    }).execute()
    return {"results_declared_at": now}


@router.get("/api/admin/exams/{test_id}/attempts")
def exam_attempts(test_id: str, supabase: Client = Depends(get_supabase),
                  user_id: str = Depends(get_user_id)):
    require_admin(supabase, user_id)
    if not _valid_uuid(test_id):
        raise HTTPException(404, "Exam not found")
    rows = supabase.table("test_attempts").select(
        "id,user_id,admit_card_no,started_at,submitted_at,score,total_marks,accuracy,time_taken_seconds"
    ).eq("test_id", test_id).order("started_at", desc=True).limit(500).execute().data or []
    uids = list({r["user_id"] for r in rows})
    profs = {}
    if uids:
        for p in supabase.table("profiles").select("id,full_name,email").in_("id", uids).execute().data or []:
            profs[p["id"]] = p
    for r in rows:
        p = profs.get(r["user_id"], {})
        r["student_name"] = p.get("full_name")
        r["student_email"] = p.get("email")
    return {"attempts": rows}


# ---------------- student: live exams ----------------

@router.get("/api/live-exams")
def list_live_exams(supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    """Published non-practice exams with derived status."""
    res = supabase.table("mock_tests").select(TEST_COLS) \
        .eq("is_published", True).neq("exam_mode", "practice") \
        .order("scheduled_start_at", desc=False).limit(100).execute()
    exams = [_serialize_exam(t) for t in res.data or []]
    # mark which ones the user already attempted
    ids = [e["id"] for e in exams]
    mine = {}
    if ids:
        for a in supabase.table("test_attempts").select("id,test_id,submitted_at,admit_card_no") \
                .eq("user_id", user_id).in_("test_id", ids).execute().data or []:
            mine[a["test_id"]] = a
    for e in exams:
        att = mine.get(e["id"])
        e["my_attempt"] = att
        e["can_start"] = e["status"] == "live" and (
            not att or (not att.get("submitted_at") and _exam_window_open(e)))
        e["admit_card_no"] = (att or {}).get("admit_card_no") or _admit_card_no(e["id"], user_id)
    return {"exams": exams}


@router.get("/api/live-exams/{test_id}")
def live_exam_detail(test_id: str, supabase: Client = Depends(get_supabase),
                     user_id: str = Depends(get_user_id)):
    if not _valid_uuid(test_id):
        raise HTTPException(404, "Exam not found")
    res = supabase.table("mock_tests").select(TEST_COLS) \
        .eq("id", test_id).eq("is_published", True).execute()
    if not res.data:
        raise HTTPException(404, "Exam not found")
    t = _serialize_exam(res.data[0])
    if _exam_mode(t) == "practice":
        raise HTTPException(404, "Not a live exam")
    prof = supabase.table("profiles").select("full_name,email").eq("id", user_id).single().execute()
    att = supabase.table("test_attempts").select(
        "id,admit_card_no,started_at,submitted_at"
    ).eq("test_id", test_id).eq("user_id", user_id).order("started_at", desc=True).limit(1).execute()
    return {
        "exam": t,
        "student": prof.data or {},
        "admit_card_no": _admit_card_no(test_id, user_id),
        "my_attempt": att.data[0] if att.data else None,
        "window_open": _exam_window_open(t),
    }


@router.post("/api/live-exams/{test_id}/start", status_code=201)
def start_live_attempt(test_id: str, supabase: Client = Depends(get_supabase),
                       user_id: str = Depends(rate_limit_user("live_exam_start", 30, 3600)),
                       x_session_token: str = Header(default=""), takeover: bool = False):
    """Start (or resume) an attempt — only inside the exam window."""
    if not _valid_uuid(test_id):
        raise HTTPException(404, "Exam not found")
    res = supabase.table("mock_tests").select(TEST_COLS).eq("id", test_id).eq("is_published", True).execute()
    if not res.data:
        raise HTTPException(404, "Exam not found")
    test = res.data[0]
    if _exam_mode(test) == "practice":
        raise HTTPException(400, "Use the mock-tests flow for practice tests")
    if not _exam_window_open(test):
        raise HTTPException(403, "Exam window is not open")

    token = uuid.uuid4().hex
    # Resume existing unfinished attempt
    existing = supabase.table("test_attempts").select("id,started_at,submitted_at,session_token") \
        .eq("user_id", user_id).eq("test_id", test_id) \
        .is_("submitted_at", "null").order("started_at", desc=True).limit(1).execute()
    if existing.data:
        att = existing.data[0]
        if att.get("session_token") and x_session_token and x_session_token != att["session_token"] and not takeover:
            raise HTTPException(409, "Another exam session is active on a different device. Confirm to take over.")
        new_tok = x_session_token or att.get("session_token") or token
        if new_tok != att.get("session_token") or takeover:
            supabase.table("test_attempts").update({
                "session_token": new_tok, "session_seen_at": _now().isoformat(),
            }).eq("id", att["id"]).execute()
        return {"attempt_id": att["id"], "resumed": True, "session_token": new_tok}

    ins = supabase.table("test_attempts").insert({
        "user_id": user_id,
        "test_id": test_id,
        "started_at": _now().isoformat(),
        "admit_card_no": _admit_card_no(test_id, user_id),
        "session_token": token,
        "session_seen_at": _now().isoformat(),
    }).execute()
    if not ins.data:
        raise HTTPException(500, "Could not start exam")
    return {"attempt_id": ins.data[0]["id"], "resumed": False, "session_token": token}


# ---------------- admin: timer control (Phase 4) ----------------

def _require_super_admin(supabase: Client, user_id: str):
    """Timer changes are restricted to role='admin' — content_manager cannot
    alter exam timing unless explicitly given the admin role."""
    res = supabase.table("user_roles").select("role").eq("user_id", user_id).execute()
    if not any(r["role"] == "admin" for r in res.data or []):
        raise HTTPException(403, "Only admins can control exam timers")


class TimeAdjustIn(BaseModel):
    adjustment_seconds: int = Field(description="Positive extends, negative reduces")
    reason: str | None = Field(default=None, max_length=500)


@router.get("/api/admin/exams/{test_id}/timers")
def exam_timers(test_id: str, supabase: Client = Depends(get_supabase),
                user_id: str = Depends(get_user_id)):
    """All attempts with computed deadline + remaining time."""
    _require_super_admin(supabase, user_id)
    if not _valid_uuid(test_id):
        raise HTTPException(404, "Exam not found")
    test = supabase.table("mock_tests").select(
        "id,duration_minutes,exam_mode,scheduled_start_at,scheduled_end_at,live_started_at,live_ended_at"
    ).eq("id", test_id).execute()
    if not test.data:
        raise HTTPException(404, "Exam not found")
    t = test.data[0]
    rows = supabase.table("test_attempts").select(
        "id,user_id,admit_card_no,started_at,submitted_at,time_adjustment_seconds"
    ).eq("test_id", test_id).order("started_at", desc=True).limit(500).execute().data or []
    uids = list({r["user_id"] for r in rows})
    profs = {p["id"]: p for p in (supabase.table("profiles").select("id,full_name,email").in_("id", uids).execute().data or [])} if uids else {}
    from app.routers.tests import _attempt_deadline, _attempt_state
    now = _now()
    out = []
    for r in rows:
        deadline = _attempt_deadline(r, t)
        p = profs.get(r["user_id"], {})
        out.append({
            **r,
            "student_name": p.get("full_name"), "student_email": p.get("email"),
            "deadline": deadline.isoformat(),
            "remaining_seconds": max(0, int((deadline - now).total_seconds())),
            "state": "submitted" if r.get("submitted_at") else _attempt_state(r, t),
        })
    return {"exam": t, "attempts": out}


@router.post("/api/admin/exams/{test_id}/attempts/{attempt_id}/time")
def adjust_attempt_time(test_id: str, attempt_id: str, payload: TimeAdjustIn,
                        supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    """Extend/reduce ONE student's deadline. Server-side only; fully audited.
    Moving the deadline into the past is allowed — the existing lazy-expiry
    logic will auto-score the attempt on next result fetch."""
    _require_super_admin(supabase, user_id)
    if not (_valid_uuid(test_id) and _valid_uuid(attempt_id)):
        raise HTTPException(404, "Not found")
    if payload.adjustment_seconds == 0:
        raise HTTPException(400, "Adjustment cannot be zero")
    if abs(payload.adjustment_seconds) > 86400 * 30:
        raise HTTPException(400, "Adjustment too large (max 30 days)")

    att = supabase.table("test_attempts").select(
        "id,test_id,user_id,started_at,submitted_at,time_adjustment_seconds"
    ).eq("id", attempt_id).eq("test_id", test_id).execute()
    if not att.data:
        raise HTTPException(404, "Attempt not found")
    a = att.data[0]
    if a.get("submitted_at"):
        raise HTTPException(400, "Attempt already submitted — time cannot be changed")

    test = supabase.table("mock_tests").select("id,duration_minutes").eq("id", test_id).execute()
    t = test.data[0]
    old_adj = int(a.get("time_adjustment_seconds") or 0)
    new_adj = old_adj + payload.adjustment_seconds

    from app.routers.tests import _attempt_deadline
    old_deadline = _attempt_deadline(a, t).isoformat()

    upd = supabase.table("test_attempts").update({
        "time_adjustment_seconds": new_adj,
    }).eq("id", attempt_id).eq("test_id", test_id).is_("submitted_at", "null").execute()
    if not upd.data:
        raise HTTPException(409, "Attempt was submitted concurrently — retry")

    new_deadline = _attempt_deadline({**a, "time_adjustment_seconds": new_adj}, t).isoformat()
    supabase.table("timer_adjustments").insert({
        "attempt_id": attempt_id, "test_id": test_id, "admin_id": user_id,
        "adjustment_seconds": payload.adjustment_seconds, "reason": payload.reason,
        "old_deadline": old_deadline, "new_deadline": new_deadline,
    }).execute()
    return {"attempt_id": attempt_id, "old_deadline": old_deadline,
            "new_deadline": new_deadline, "adjustment_seconds": payload.adjustment_seconds}


class WindowAdjustIn(BaseModel):
    extend_seconds: int = Field(description="Positive extends window, negative shortens")
    reason: str | None = Field(default=None, max_length=500)


@router.post("/api/admin/exams/{test_id}/extend-window")
def adjust_exam_window(test_id: str, payload: WindowAdjustIn,
                       supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    """Extend/reduce the WHOLE exam window for everyone:
    - scheduled: shifts scheduled_end_at
    - live: shifts live_ended_at
    - practice: changes duration_minutes (per-attempt length)
    """
    _require_super_admin(supabase, user_id)
    if not _valid_uuid(test_id):
        raise HTTPException(404, "Exam not found")
    if payload.extend_seconds == 0:
        raise HTTPException(400, "Adjustment cannot be zero")
    if abs(payload.extend_seconds) > 86400 * 30:
        raise HTTPException(400, "Adjustment too large (max 30 days)")

    res = supabase.table("mock_tests").select(
        "id,exam_mode,duration_minutes,scheduled_end_at,live_ended_at"
    ).eq("id", test_id).execute()
    if not res.data:
        raise HTTPException(404, "Exam not found")
    t = res.data[0]
    mode = _exam_mode(t)
    now = _now()
    updates = {}
    old_value = None

    try:
        if mode == "scheduled" and t.get("scheduled_end_at"):
            old = _parse_ts(t["scheduled_end_at"])
            new = old + timedelta(seconds=payload.extend_seconds)
            if new <= _parse_ts(t.get("scheduled_start_at") or now.isoformat()):
                raise HTTPException(400, "New end time is before the start time")
            updates["scheduled_end_at"] = new.isoformat()
            old_value = old.isoformat()
        elif mode == "live" and t.get("live_ended_at"):
            old = _parse_ts(t["live_ended_at"])
            new = old + timedelta(seconds=payload.extend_seconds)
            updates["live_ended_at"] = new.isoformat()
            old_value = old.isoformat()
        elif mode == "practice":
            old_min = int(t.get("duration_minutes") or 60)
            new_min = max(5, old_min + payload.extend_seconds // 60)
            updates["duration_minutes"] = new_min
            old_value = old_min
        else:
            raise HTTPException(400, f"Cannot adjust window for exam_mode='{mode}' in its current state")
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(400, "Invalid stored timestamps")

    upd = supabase.table("mock_tests").update(updates).eq("id", test_id).execute()
    if not upd.data:
        raise HTTPException(404, "Exam not found")
    supabase.table("timer_adjustments").insert({
        "attempt_id": None, "test_id": test_id, "admin_id": user_id,
        "adjustment_seconds": payload.extend_seconds, "reason": payload.reason or "exam_window_adjust",
        "old_deadline": old_value, "new_deadline": next(iter(updates.values())),
    }).execute()
    return {"test_id": test_id, "updates": updates}
