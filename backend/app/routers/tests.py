import uuid
from datetime import datetime, timedelta, timezone
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Header
from pydantic import BaseModel, Field
from supabase import Client
from app.deps import get_supabase, get_user_id, rate_limit_user

router = APIRouter(prefix="/api/tests", tags=["tests"])

# Grace period after the official duration during which a submit is still
# accepted (covers auto-submit/network latency). No new answers are saved
# after expiry + grace.
SUBMIT_GRACE = timedelta(seconds=120)


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _parse_ts(value: str) -> datetime:
    return datetime.fromisoformat(str(value).replace("Z", "+00:00"))


def _valid_uuid(value: str) -> bool:
    try:
        uuid.UUID(str(value))
        return True
    except (ValueError, AttributeError, TypeError):
        return False


def _get_test(supabase: Client, test_id: str, require_published: bool = True):
    if not _valid_uuid(test_id):
        raise HTTPException(404, "Test not found")
    q = supabase.table("mock_tests").select(
        "id,title,description,test_type,duration_minutes,total_marks,"
        "negative_marking,is_premium,is_published,exam_id,created_at,"
        "exam_mode,scheduled_start_at,scheduled_end_at,live_started_at,"
        "live_ended_at,instructions,sections,results_declared_at"
    ).eq("id", test_id)
    if require_published:
        q = q.eq("is_published", True)
    res = q.execute()
    if not res.data:
        raise HTTPException(404, "Test not found")
    return res.data[0]


def _require_premium_access(supabase: Client, test: dict, user_id: str):
    if not test.get("is_premium"):
        return
    prof = supabase.table("profiles").select("membership").eq("id", user_id).single().execute()
    if (prof.data or {}).get("membership") != "premium":
        raise HTTPException(403, "This test requires Premium membership")


def _attempt_deadline(att: dict, test: dict) -> datetime:
    """Server-side expiry = started_at + configured duration + admin time
    adjustment (+ grace for submit). Browser clocks are never trusted."""
    started = _parse_ts(att["started_at"])
    duration = int(test.get("duration_minutes") or 60)
    adjustment = int(att.get("time_adjustment_seconds") or 0)
    return started + timedelta(minutes=max(duration, 1), seconds=adjustment)


def _attempt_state(att: dict, test: dict) -> str:
    """Derive attempt state: 'submitted' | 'in_progress' | 'expired'."""
    if att.get("submitted_at"):
        return "submitted"
    if _now() > _attempt_deadline(att, test) + SUBMIT_GRACE:
        return "expired"
    return "in_progress"


def _exam_mode(test: dict) -> str:
    return test.get("exam_mode") or "practice"


def _exam_window_open(test: dict) -> bool:
    """Government-exam style window check.

    practice   -> always open
    scheduled  -> scheduled_start_at <= now <= scheduled_end_at
    live       -> live_started_at <= now <= live_ended_at
                  (live_ended_at falls back to live_started_at + duration)
    """
    mode = _exam_mode(test)
    now = _now()
    try:
        if mode == "scheduled":
            if not test.get("scheduled_start_at") or not test.get("scheduled_end_at"):
                return False
            return _parse_ts(test["scheduled_start_at"]) <= now <= _parse_ts(test["scheduled_end_at"])
        if mode == "live":
            if not test.get("live_started_at"):
                return False
            start = _parse_ts(test["live_started_at"])
            if test.get("live_ended_at"):
                end = _parse_ts(test["live_ended_at"])
            else:
                end = start + timedelta(minutes=max(int(test.get("duration_minutes") or 60), 1))
            return start <= now <= end
    except (ValueError, TypeError):
        return False
    return True


def _admit_card_no(test_id: str, user_id: str) -> str:
    """Deterministic admit card number, e.g. EP-1A2B3C4D-9F8E7D6C."""
    return f"EP-{str(test_id).replace('-', '')[:8].upper()}-{str(user_id).replace('-', '')[:8].upper()}"


def _get_attempt(supabase: Client, attempt_id: str, user_id: str):
    if not _valid_uuid(attempt_id):
        raise HTTPException(404, "Attempt not found")
    res = supabase.table("test_attempts").select(
        "id,user_id,test_id,started_at,submitted_at,score,total_marks,accuracy,time_taken_seconds,time_adjustment_seconds"
    ).eq("id", attempt_id).eq("user_id", user_id).execute()
    if not res.data:
        raise HTTPException(404, "Attempt not found")
    return res.data[0]


# NOTE: /my-attempts MUST be declared before /{test_id} — otherwise FastAPI
# matches "my-attempts" as a test_id and the endpoint is unreachable.
@router.get("/my-attempts")
def my_attempts(supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    res = supabase.table("test_attempts").select(
        "id,test_id,score,total_marks,accuracy,submitted_at,time_taken_seconds,started_at"
    ).eq("user_id", user_id).order("started_at", desc=True).limit(100).execute()
    return {"attempts": res.data}


@router.get("")
def list_tests(supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    res = supabase.table("mock_tests").select(
        "id,title,description,test_type,duration_minutes,total_marks,is_premium"
    ).eq("is_published", True).order("created_at", desc=True).limit(200).execute()
    return {"tests": res.data}


@router.get("/{test_id}")
def get_test(test_id: str, supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    test = _get_test(supabase, test_id)
    _require_premium_access(supabase, test, user_id)
    # Live/scheduled exams: questions are only visible inside the exam window.
    if _exam_mode(test) != "practice" and not _exam_window_open(test):
        raise HTTPException(403, "This exam is not live right now.")
    # Questions are returned WITHOUT correct_option/explanation — answers are
    # only revealed by /attempts/{id}/result after submission.
    qs = supabase.table("mock_test_questions").select(
        "id,question_text,options,marks,order_index,section"
    ).eq("test_id", test_id).order("order_index").execute()
    return {"test": test, "questions": qs.data}


def _check_session(att: dict, token: str) -> None:
    """Reject writes from a different exam session (second device/tab that
    took over without confirmation). Empty token = legacy client, allowed."""
    stored = att.get("session_token")
    if stored and token and token != stored:
        raise HTTPException(409, "Another exam session is active on a different device.")


@router.post("/{test_id}/attempts")
def start_attempt(test_id: str, supabase: Client = Depends(get_supabase),
                  user_id: str = Depends(rate_limit_user("test_start", 60, 3600)),
                  x_session_token: str = Header(default=""), takeover: bool = False):
    test = _get_test(supabase, test_id)
    _require_premium_access(supabase, test, user_id)
    if _exam_mode(test) != "practice" and not _exam_window_open(test):
        raise HTTPException(403, "This exam is not live right now. Check the schedule on the Live Exams page.")

    # Resume an existing unfinished attempt instead of creating duplicates.
    existing = supabase.table("test_attempts").select("*").eq(
        "user_id", user_id
    ).eq("test_id", test_id).is_("submitted_at", "null").order("started_at", desc=True).limit(1).execute()
    if existing.data:
        att = existing.data[0]
        if _attempt_state(att, test) == "in_progress":
            stored_tok = att.get("session_token")
            if stored_tok and x_session_token and x_session_token != stored_tok and not takeover:
                raise HTTPException(409, "Another exam session is active on a different device. Confirm to take over.")
            token = x_session_token or stored_tok or uuid.uuid4().hex
            if token != stored_tok or takeover:
                supabase.table("test_attempts").update({
                    "session_token": token,
                    "session_seen_at": _now().isoformat(),
                }).eq("id", att["id"]).execute()
            return {"attempt_id": att["id"], "started_at": att["started_at"],
                    "resumed": True, "session_token": token}
        # stale unfinished attempt — close it so a fresh attempt can start
        deadline = _attempt_deadline(att, test)
        supabase.table("test_attempts").update({
            "submitted_at": min(deadline, _now()).isoformat(),
        }).eq("id", att["id"]).is_("submitted_at", "null").execute()

    token = uuid.uuid4().hex
    res = supabase.table("test_attempts").insert({
        "user_id": user_id,
        "test_id": test_id,
        "started_at": _now().isoformat(),
        "admit_card_no": _admit_card_no(test_id, user_id),
        "session_token": token,
        "session_seen_at": _now().isoformat(),
    }).execute()
    if not res.data:
        raise HTTPException(500, "Could not start attempt")
    return {"attempt_id": res.data[0]["id"], "started_at": res.data[0]["started_at"],
            "session_token": token}


class AnswerIn(BaseModel):
    question_id: str
    selected_option: Optional[int] = Field(default=None, ge=0, le=10)
    flagged: bool = False
    time_spent_seconds: int = Field(default=0, ge=0, le=86400)


class SubmitIn(BaseModel):
    answers: list[AnswerIn] = Field(max_length=500)


def _score(supabase, attempt_id, test_id):
    """Compute score server-side (never trust client)."""
    test = supabase.table("mock_tests").select("negative_marking").eq("id", test_id).single().execute().data
    neg = float((test or {}).get("negative_marking") or 0)
    qs = {q["id"]: q for q in supabase.table("mock_test_questions").select("id,correct_option,marks").eq("test_id", test_id).execute().data}
    answers = supabase.table("student_answers").select("question_id,selected_option").eq("attempt_id", attempt_id).execute().data
    score = correct = incorrect = unattempted = 0.0
    for a in answers:
        q = qs.get(a["question_id"])
        if not q:
            continue
        marks = float(q["marks"])
        if a["selected_option"] is None:
            unattempted += 1
        elif a["selected_option"] == q["correct_option"]:
            score += marks; correct += 1
        else:
            score += -neg if neg else 0; incorrect += 1
    total_q = len(qs)
    attempted = correct + incorrect
    accuracy = round(correct / attempted * 100, 1) if attempted else 0.0
    total_marks = sum(float(q["marks"]) for q in qs.values())
    return score, total_marks, accuracy, total_q, correct, incorrect, unattempted


@router.post("/attempts/{attempt_id}/answers")
def save_answers(attempt_id: str, payload: SubmitIn, supabase: Client = Depends(get_supabase),
                 user_id: str = Depends(rate_limit_user("test_answers", 300, 3600)),
                 x_session_token: str = Header(default="")):
    att = _get_attempt(supabase, attempt_id, user_id)
    _check_session(att, x_session_token)
    if att.get("submitted_at"):
        raise HTTPException(400, "Attempt already submitted")

    test = _get_test(supabase, att["test_id"], require_published=False)
    deadline = _attempt_deadline(att, test)
    if _now() > deadline + SUBMIT_GRACE:
        raise HTTPException(400, "Attempt has expired")

    # Validate every question_id belongs to this test and that the selected
    # option index is within that question's option range.
    qs_rows = supabase.table("mock_test_questions").select("id,options").eq("test_id", att["test_id"]).execute().data
    qmap = {q["id"]: q for q in qs_rows}
    rows = []
    for a in payload.answers:
        q = qmap.get(a.question_id)
        if not q:
            raise HTTPException(400, "Answer contains a question that does not belong to this test")
        n_options = len(q.get("options") or [])
        if a.selected_option is not None and a.selected_option >= n_options:
            raise HTTPException(400, "Invalid option index for a question in this test")
        rows.append({
            "attempt_id": attempt_id,
            "question_id": a.question_id,
            "selected_option": a.selected_option,
            "flagged": a.flagged,
            "time_spent_seconds": a.time_spent_seconds,
        })
    if rows:
        supabase.table("student_answers").upsert(rows, on_conflict="attempt_id,question_id").execute()
    return {"saved": len(rows)}


@router.post("/attempts/{attempt_id}/submit")
def submit_attempt(attempt_id: str, supabase: Client = Depends(get_supabase),
                   user_id: str = Depends(rate_limit_user("test_submit", 30, 3600)),
                   x_session_token: str = Header(default="")):
    att = _get_attempt(supabase, attempt_id, user_id)
    _check_session(att, x_session_token)
    if att.get("submitted_at"):
        raise HTTPException(400, "Already submitted")

    test = _get_test(supabase, att["test_id"], require_published=False)
    deadline = _attempt_deadline(att, test)
    expired = _now() > deadline

    test_id = att["test_id"]
    score, total_marks, accuracy, total_q, correct, incorrect, unattempted = _score(supabase, attempt_id, test_id)
    started = _parse_ts(att["started_at"])
    elapsed = max(0, int((_now() - started).total_seconds()))
    # Cap recorded time at duration + grace so late submits can't inflate it.
    max_elapsed = int((deadline - started).total_seconds()) + int(SUBMIT_GRACE.total_seconds())
    elapsed = min(elapsed, max(0, max_elapsed))

    # Atomic claim: only one concurrent submit can win the conditional update.
    upd = supabase.table("test_attempts").update({
        "submitted_at": min(_now(), deadline + SUBMIT_GRACE).isoformat(),
        "score": score, "total_marks": total_marks, "accuracy": accuracy,
        "time_taken_seconds": elapsed,
    }).eq("id", attempt_id).eq("user_id", user_id).is_("submitted_at", "null").execute()
    if not upd.data:
        raise HTTPException(400, "Already submitted")

    # Live/scheduled exams: score is stored but NOT returned — the student
    # only sees it after the admin declares results.
    if _exam_mode(test) != "practice":
        return {"submitted": True,
                "message": "Your answers were recorded. The result will be declared by the exam authority."}

    return {
        "score": score, "total_marks": total_marks, "accuracy": accuracy,
        "time_taken_seconds": elapsed,
        "total_questions": total_q, "correct": correct,
        "incorrect": incorrect, "unattempted": unattempted,
        "expired": expired,
    }


@router.get("/attempts/{attempt_id}/answers")
def get_saved_answers(attempt_id: str, supabase: Client = Depends(get_supabase),
                      user_id: str = Depends(get_user_id)):
    """Return the student's own saved answers (no correct_option/explanation)
    so a resumed attempt can restore state. Works for live exams too —
    answers are the student's own data, not results."""
    att = _get_attempt(supabase, attempt_id, user_id)
    rows = supabase.table("student_answers").select(
        "question_id,selected_option,flagged,time_spent_seconds"
    ).eq("attempt_id", attempt_id).execute().data or []
    return {"attempt_id": attempt_id, "submitted": bool(att.get("submitted_at")), "answers": rows}


@router.get("/attempts/{attempt_id}/result")
def attempt_result(attempt_id: str, supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    att = _get_attempt(supabase, attempt_id, user_id)
    test = _get_test(supabase, att["test_id"], require_published=False)
    # Government-exam style: results stay hidden until admin declares them.
    if _exam_mode(test) != "practice" and not test.get("results_declared_at"):
        raise HTTPException(403, "Result has not been declared yet. Please check back later.")
    if not att.get("submitted_at"):
        if _attempt_state(att, test) != "expired":
            raise HTTPException(400, "Attempt not submitted yet")
        # Expired-but-never-submitted attempt: score it lazily so the student
        # still gets a result, then persist so it only happens once.
        score, total_marks, accuracy, total_q, correct, incorrect, unattempted = _score(
            supabase, attempt_id, att["test_id"])
        started = _parse_ts(att["started_at"])
        deadline = _attempt_deadline(att, test)
        supabase.table("test_attempts").update({
            "submitted_at": deadline.isoformat(),
            "score": score, "total_marks": total_marks, "accuracy": accuracy,
            "time_taken_seconds": max(0, int((deadline - started).total_seconds())),
        }).eq("id", attempt_id).is_("submitted_at", "null").execute()
        att = _get_attempt(supabase, attempt_id, user_id)

    answers = supabase.table("student_answers").select("*").eq("attempt_id", attempt_id).execute().data
    qs = supabase.table("mock_test_questions").select("*").eq("test_id", att["test_id"]).execute().data
    qmap = {q["id"]: q for q in qs}
    detailed = []
    for a in answers:
        q = qmap.get(a["question_id"])
        if q:
            detailed.append({**a, "question_text": q["question_text"], "options": q["options"],
                             "correct_option": q["correct_option"], "explanation": q.get("explanation"),
                             "is_correct": a["selected_option"] == q["correct_option"] and a["selected_option"] is not None})
    return {"attempt": att, "answers": detailed}
