import uuid
from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from supabase import Client
from app.deps import get_supabase, get_user_id

router = APIRouter(prefix="/api/tests", tags=["tests"])


@router.get("")
def list_tests(supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    res = supabase.table("mock_tests").select("id,title,description,test_type,duration_minutes,total_marks,is_premium").eq("is_published", True).execute()
    return {"tests": res.data}


@router.get("/{test_id}")
def get_test(test_id: str, supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    test = supabase.table("mock_tests").select("*").eq("id", test_id).eq("is_published", True).single().execute()
    if not test.data:
        raise HTTPException(404, "Test not found")
    # strip correct answers for premium-free gating handled client-side; questions returned without answers
    qs = supabase.table("mock_test_questions").select(
        "id,question_text,options,marks,order_index"
    ).eq("test_id", test_id).order("order_index").execute()
    return {"test": test.data, "questions": qs.data}


@router.post("/{test_id}/attempts")
def start_attempt(test_id: str, supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    test = supabase.table("mock_tests").select("id,is_premium").eq("id", test_id).single().execute()
    if not test.data:
        raise HTTPException(404, "Test not found")
    if test.data["is_premium"]:
        prof = supabase.table("profiles").select("membership").eq("id", user_id).single().execute()
        if prof.data.get("membership") != "premium":
            raise HTTPException(403, "This test requires Premium membership")
    res = supabase.table("test_attempts").insert({"user_id": user_id, "test_id": test_id}).execute()
    return {"attempt_id": res.data[0]["id"], "started_at": res.data[0]["started_at"]}


class AnswerIn(BaseModel):
    question_id: str
    selected_option: int | None = None
    flagged: bool = False
    time_spent_seconds: int = 0


class SubmitIn(BaseModel):
    answers: list[AnswerIn]


def _score(supabase, attempt_id, test_id, user_id):
    """Compute score server-side (never trust client)."""
    test = supabase.table("mock_tests").select("negative_marking").eq("id", test_id).single().execute().data
    neg = float(test.get("negative_marking") or 0)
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
def save_answers(attempt_id: str, payload: SubmitIn, supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    att = supabase.table("test_attempts").select("id,user_id,test_id,submitted_at").eq("id", attempt_id).eq("user_id", user_id).single().execute()
    if not att.data:
        raise HTTPException(404, "Attempt not found")
    if att.data["submitted_at"]:
        raise HTTPException(400, "Attempt already submitted")
    rows = [{
        "attempt_id": attempt_id,
        "question_id": a.question_id,
        "selected_option": a.selected_option,
        "flagged": a.flagged,
        "time_spent_seconds": a.time_spent_seconds,
    } for a in payload.answers]
    if rows:
        supabase.table("student_answers").upsert(rows, on_conflict="attempt_id,question_id").execute()
    return {"saved": len(rows)}


@router.post("/attempts/{attempt_id}/submit")
def submit_attempt(attempt_id: str, supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    att = supabase.table("test_attempts").select("id,user_id,test_id,started_at,submitted_at").eq("id", attempt_id).eq("user_id", user_id).single().execute()
    if not att.data:
        raise HTTPException(404, "Attempt not found")
    if att.data["submitted_at"]:
        raise HTTPException(400, "Already submitted")

    test_id = att.data["test_id"]
    # score from stored answers
    score, total_marks, accuracy, total_q, correct, incorrect, unattempted = _score(supabase, attempt_id, test_id, user_id)
    started = datetime.fromisoformat(att.data["started_at"].replace("Z", "+00:00"))
    elapsed = int((datetime.now(timezone.utc) - started).total_seconds())

    supabase.table("test_attempts").update({
        "submitted_at": datetime.now(timezone.utc).isoformat(),
        "score": score, "total_marks": total_marks, "accuracy": accuracy,
        "time_taken_seconds": elapsed,
    }).eq("id", attempt_id).execute()

    return {
        "score": score, "total_marks": total_marks, "accuracy": accuracy,
        "time_taken_seconds": elapsed,
        "total_questions": total_q, "correct": correct,
        "incorrect": incorrect, "unattempted": unattempted,
    }


@router.get("/attempts/{attempt_id}/result")
def attempt_result(attempt_id: str, supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    att = supabase.table("test_attempts").select("*").eq("id", attempt_id).eq("user_id", user_id).single().execute()
    if not att.data:
        raise HTTPException(404, "Attempt not found")
    if not att.data["submitted_at"]:
        raise HTTPException(400, "Attempt not submitted yet")
    answers = supabase.table("student_answers").select("*").eq("attempt_id", attempt_id).execute().data
    qs = supabase.table("mock_test_questions").select("*").eq("test_id", att.data["test_id"]).execute().data
    qmap = {q["id"]: q for q in qs}
    detailed = []
    for a in answers:
        q = qmap.get(a["question_id"])
        if q:
            detailed.append({**a, "question_text": q["question_text"], "options": q["options"],
                             "correct_option": q["correct_option"], "explanation": q.get("explanation"),
                             "is_correct": a["selected_option"] == q["correct_option"] and a["selected_option"] is not None})
    return {"attempt": att.data, "answers": detailed}


@router.get("/my-attempts")
def my_attempts(supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    res = supabase.table("test_attempts").select("id,test_id,score,total_marks,accuracy,submitted_at,time_taken_seconds") \
        .eq("user_id", user_id).order("submitted_at", desc=True).execute()
    return {"attempts": res.data}
