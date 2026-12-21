"""Student academic performance history (Phase 6).

Server-side aggregation over test_attempts + student_answers.
All queries are owner-scoped; live-exam scores stay hidden until the
admin declares results (same rule as /api/tests/attempts/{id}/result).
"""
from fastapi import APIRouter, Depends, HTTPException, Query
from supabase import Client

from app.deps import get_supabase, get_user_id
from app.routers.tests import _get_test, _exam_mode

router = APIRouter(prefix="/api/performance", tags=["performance"])

_ATTEMPT_COLS = ("id,test_id,started_at,submitted_at,score,total_marks,"
                 "accuracy,time_taken_seconds,time_adjustment_seconds,admit_card_no")


def _hidden_result_test_ids(supabase: Client, user_id: str) -> set:
    """Test ids whose results are NOT yet declared (live/scheduled exams)."""
    res = supabase.table("mock_tests").select("id,exam_mode,results_declared_at") \
        .neq("exam_mode", "practice").execute()
    return {t["id"] for t in (res.data or [])
            if (t.get("exam_mode") or "practice") != "practice" and not t.get("results_declared_at")}


def _mask(a: dict, hidden: set) -> dict:
    if a.get("test_id") in hidden:
        return {**a, "score": None, "total_marks": None, "accuracy": None,
                "result_pending": True}
    return {**a, "result_pending": False}


@router.get("/summary")
def summary(supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    hidden = _hidden_result_test_ids(supabase, user_id)
    rows = supabase.table("test_attempts").select(_ATTEMPT_COLS) \
        .eq("user_id", user_id).order("submitted_at", desc=True).limit(500).execute().data or []
    done = [_mask(a, hidden) for a in rows if a.get("submitted_at")]
    scored = [a for a in done if a.get("score") is not None]
    scores = [float(a["score"]) for a in scored]
    accs = [float(a["accuracy"]) for a in scored if a.get("accuracy") is not None]
    best = max(scores) if scores else None
    # improvement: avg of last 5 vs previous 5
    last5 = scores[:5]
    prev5 = scores[5:10]
    improvement = None
    if last5 and prev5:
        improvement = round(sum(last5) / len(last5) - sum(prev5) / len(prev5), 2)
    return {
        "total_attempts": len(rows),
        "completed": len(done),
        "pending_results": len(done) - len(scored),
        "average_score": round(sum(scores) / len(scores), 2) if scores else None,
        "highest_score": best,
        "average_accuracy": round(sum(accs) / len(accs), 1) if accs else None,
        "total_study_seconds": sum(int(a.get("time_taken_seconds") or 0) for a in done),
        "improvement_vs_previous": improvement,
    }


@router.get("/history")
def history(supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id),
            page: int = Query(default=1, ge=1), limit: int = Query(default=20, ge=1, le=100)):
    hidden = _hidden_result_test_ids(supabase, user_id)
    q = supabase.table("test_attempts").select(_ATTEMPT_COLS, count="exact") \
        .eq("user_id", user_id).order("submitted_at", desc=True)
    res = q.range((page - 1) * limit, page * limit - 1).execute()
    tests = {t["id"]: t for t in supabase.table("mock_tests").select("id,title,exam_mode") \
        .in_("id", list({a["test_id"] for a in (res.data or [])}) or ["00000000-0000-0000-0000-000000000000"]).execute().data or []}
    items = []
    for a in res.data or []:
        t = tests.get(a["test_id"], {})
        items.append({**_mask(a, hidden), "test_title": t.get("title"), "exam_mode": t.get("exam_mode")})
    return {"items": items, "total": res.count or 0, "page": page, "limit": limit}


@router.get("/analysis")
def analysis(supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    """Subject/topic-wise correct vs incorrect breakdown from real answers."""
    hidden = _hidden_result_test_ids(supabase, user_id)
    attempts = supabase.table("test_attempts").select("id,test_id,submitted_at") \
        .eq("user_id", user_id).not_.is_("submitted_at", "null").limit(200).execute().data or []
    attempts = [a for a in attempts if a["test_id"] not in hidden]
    if not attempts:
        return {"subjects": [], "topics": [], "message": "Take some tests first."}
    att_ids = [a["id"] for a in attempts]
    answers = []
    for i in range(0, len(att_ids), 100):
        chunk = att_ids[i:i + 100]
        answers += supabase.table("student_answers").select(
            "attempt_id,question_id,selected_option"
        ).in_("attempt_id", chunk).execute().data or []
    qids = list({a["question_id"] for a in answers})
    qmap = {}
    for i in range(0, len(qids), 200):
        for q in supabase.table("mock_test_questions").select(
            "id,correct_option,question_bank_id,marks"
        ).in_("id", qids[i:i + 200]).execute().data or []:
            qmap[q["id"]] = q
    bank_ids = list({q["question_bank_id"] for q in qmap.values() if q.get("question_bank_id")})
    bmap = {}
    if bank_ids:
        for i in range(0, len(bank_ids), 200):
            for b in supabase.table("question_bank").select("id,subject_id,topic").in_("id", bank_ids[i:i + 200]).execute().data or []:
                bmap[b["id"]] = b
    subj_ids = list({b["subject_id"] for b in bmap.values() if b.get("subject_id")})
    smap = {s["id"]: s["name"] for s in supabase.table("subjects").select("id,name").in_("id", subj_ids or ["00000000-0000-0000-0000-000000000000"]).execute().data or []}

    subjects: dict = {}
    topics: dict = {}
    for a in answers:
        q = qmap.get(a["question_id"])
        if not q or a.get("selected_option") is None:
            continue
        correct = a["selected_option"] == q.get("correct_option")
        b = bmap.get(q.get("question_bank_id") or "", {})
        sname = smap.get(b.get("subject_id") or "", "General")
        tname = b.get("topic") or "General"
        for store, key in ((subjects, sname), (topics, f"{sname} / {tname}")):
            e = store.setdefault(key, {"correct": 0, "incorrect": 0})
            e["correct" if correct else "incorrect"] += 1

    def rows(d):
        return sorted(
            ({"name": k, **v, "total": v["correct"] + v["incorrect"],
              "accuracy": round(v["correct"] / (v["correct"] + v["incorrect"]) * 100, 1)}
             for k, v in d.items() if v["correct"] + v["incorrect"] > 0),
            key=lambda r: r["accuracy"])
    return {"subjects": rows(subjects), "topics": rows(topics)}
