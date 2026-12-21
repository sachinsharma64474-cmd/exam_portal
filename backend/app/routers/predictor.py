"""PAT AI Exam Predictor + personal student analyzer (Phases 5 & 7).

Evidence-based: topic priorities come from REAL question_occurrences /
question_bank frequency — the LLM only ranks and explains, never invents
probabilities. Generated questions stay 'draft' until an admin approves
them; approval can publish into question_bank.
"""
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from supabase import Client

from app.deps import get_supabase, get_user_id, rate_limit_user
from app.routers.admin import require_admin
from app.services.ai import chat_json, embeddings_available as _emb

router = APIRouter(tags=["predictor"])


def _freq_by_topic(supabase: Client, exam_id: str | None) -> dict:
    """Real PYQ frequency: topic -> {count, years, sample_questions}."""
    q = supabase.table("question_bank").select("id,topic,subject_id,question_text")
    if exam_id:
        q = q.eq("exam_id", exam_id)
    bank = {b["id"]: b for b in q.limit(2000).execute().data or []}
    occ = supabase.table("question_occurrences").select(
        "question_bank_id,year"
    ).in_("question_bank_id", list(bank.keys())[:500] or ["00000000-0000-0000-0000-000000000000"]).execute().data or []
    freq: dict = {}
    for o in occ:
        b = bank.get(o["question_bank_id"])
        if not b:
            continue
        key = b.get("topic") or "General"
        e = freq.setdefault(key, {"count": 0, "years": set(), "samples": []})
        e["count"] += 1
        if o.get("year"):
            e["years"].add(o["year"])
        if len(e["samples"]) < 2 and b.get("question_text"):
            e["samples"].append(b["question_text"][:120])
    return {k: {"count": v["count"], "years": sorted(v["years"]), "samples": v["samples"]}
            for k, v in freq.items()}


PREDICT_PROMPT = """You are an exam-pattern analyst for Indian government exams (MPPSC, MPESB, MP Patwari, MP Police, SSC, Railway).
Given REAL previous-year-question frequency data, produce a JSON prediction. Do NOT invent probabilities or claim questions are guaranteed.

Frequency data (topic -> count, years seen, sample questions):
{freq}

Return JSON:
{{
  "high_priority_topics": [{{"topic": str, "reason": str, "evidence_years": [int]}}],
  "expected_focus_areas": [str],
  "trend_notes": [str],
  "confidence": "low|medium|high",
  "confidence_reason": str,
  "disclaimer": "Predictions are based on historical PYQ patterns and do not guarantee actual exam content."
}}"""


@router.get("/api/ai/exam-prediction")
def exam_prediction(exam_id: str | None = None,
                    supabase: Client = Depends(get_supabase),
                    user_id: str = Depends(get_user_id)):
    """Latest APPROVED exam-wide prediction, or a fresh draft for admins."""
    q = supabase.table("ai_predictions").select("*") \
        .eq("kind", "prediction").is_("user_id", "null")
    if exam_id:
        q = q.eq("exam_id", exam_id)
    approved = q.eq("status", "approved").order("created_at", desc=True).limit(1).execute()
    if approved.data:
        return {"prediction": approved.data[0], "cached": True}
    roles = supabase.table("user_roles").select("role").eq("user_id", user_id).execute()
    is_admin = any(r["role"] in ("admin", "content_manager") for r in roles.data or [])
    if not is_admin:
        raise HTTPException(404, "No approved prediction available yet")
    return {"prediction": None, "cached": False}


@router.post("/api/admin/predictions/generate")
def generate_prediction(payload: dict, supabase: Client = Depends(get_supabase),
                        user_id: str = Depends(rate_limit_user("ai_predict", 20, 3600))):
    """Admin: generate a fresh prediction draft from real PYQ frequency."""
    require_admin(supabase, user_id)
    if not _emb():
        raise HTTPException(503, "OpenAI is not configured")
    exam_id = payload.get("exam_id")
    freq = _freq_by_topic(supabase, exam_id)
    if not freq:
        raise HTTPException(400, "No verified PYQ frequency data available for this exam yet")
    top = dict(sorted(freq.items(), key=lambda kv: -kv[1]["count"])[:25])
    raw = chat_json([{"role": "user", "content": PREDICT_PROMPT.format(freq=top)}])
    import json
    try:
        parsed = json.loads(raw)
    except Exception:
        raise HTTPException(502, "AI returned an unreadable prediction")
    sources = [{"topic": k, "occurrences": v["count"], "years": v["years"]} for k, v in top.items()]
    res = supabase.table("ai_predictions").insert({
        "exam_id": exam_id, "user_id": None, "kind": "prediction",
        "payload": parsed, "confidence": parsed.get("confidence"),
        "sources": sources, "status": "draft", "created_by": None,
    }).execute()
    return {"prediction": res.data[0] if res.data else None}


@router.patch("/api/admin/predictions/{pid}")
def review_prediction(pid: str, payload: dict, supabase: Client = Depends(get_supabase),
                      user_id: str = Depends(get_user_id)):
    require_admin(supabase, user_id)
    status = payload.get("status")
    if status not in ("approved", "rejected"):
        raise HTTPException(400, "status must be approved or rejected")
    res = supabase.table("ai_predictions").update({
        "status": status, "reviewed_by": user_id,
        "review_note": payload.get("note"),
    }).eq("id", pid).execute()
    if not res.data:
        raise HTTPException(404, "Prediction not found")
    return res.data[0]


# ---------- generated practice questions (draft -> approve -> publish) ----------

GEN_Q_PROMPT = """Create {count} original practice MCQs for topic '{topic}' in a government exam context.
Rules: questions must be NEW (not copied), 4 options, one clearly correct, include explanation and difficulty.
Return JSON: {{"questions": [{{"question_text": str, "options": [str x4], "correct_option": int, "explanation": str, "difficulty": "easy|medium|difficult"}}]}}
Never claim these are real previous-year questions."""


@router.post("/api/admin/predictions/{pid}/generate-questions")
def generate_questions(pid: str, payload: dict, supabase: Client = Depends(get_supabase),
                       user_id: str = Depends(rate_limit_user("ai_genq", 30, 3600))):
    require_admin(supabase, user_id)
    if not _emb():
        raise HTTPException(503, "OpenAI is not configured")
    pred = supabase.table("ai_predictions").select("*").eq("id", pid).execute()
    if not pred.data:
        raise HTTPException(404, "Prediction not found")
    p = pred.data[0]
    topic = payload.get("topic")
    if not topic:
        topics = (p.get("payload") or {}).get("high_priority_topics") or []
        topic = topics[0]["topic"] if topics else None
    if not topic:
        raise HTTPException(400, "Provide a topic — prediction has no priority topics")
    count = max(1, min(int(payload.get("count", 5)), 20))
    raw = chat_json([{"role": "user", "content": GEN_Q_PROMPT.format(topic=topic, count=count)}])
    import json
    try:
        parsed = json.loads(raw)
    except Exception:
        raise HTTPException(502, "AI returned unreadable questions")
    rows = []
    for q in (parsed.get("questions") or [])[:count]:
        opts = q.get("options") or []
        ci = q.get("correct_option")
        if len(opts) != 4 or not isinstance(ci, int) or ci < 0 or ci > 3:
            continue
        rows.append({
            "prediction_id": pid, "exam_id": p.get("exam_id"),
            "question_text": q.get("question_text", "")[:4000],
            "options": opts, "correct_option": ci,
            "explanation": q.get("explanation"),
            "difficulty": q.get("difficulty") if q.get("difficulty") in ("easy", "medium", "difficult") else "medium",
            "topic": topic, "status": "draft", "created_by": user_id,
            "source_reference": f"ai_prediction:{pid}",
        })
    if not rows:
        raise HTTPException(502, "AI produced no valid questions")
    res = supabase.table("ai_generated_questions").insert(rows).execute()
    return {"inserted": len(res.data or []), "status": "draft — needs admin approval"}


@router.get("/api/admin/ai-questions")
def list_ai_questions(status: str = "draft", supabase: Client = Depends(get_supabase),
                      user_id: str = Depends(get_user_id)):
    require_admin(supabase, user_id)
    return {"questions": supabase.table("ai_generated_questions").select("*") \
        .eq("status", status).order("created_at", desc=True).limit(200).execute().data}


class ReviewQIn(BaseModel):
    status: str = Field(pattern="^(approved|rejected)$")
    note: str | None = None
    publish_to_bank: bool = False


@router.patch("/api/admin/ai-questions/{qid}")
def review_ai_question(qid: str, payload: ReviewQIn, supabase: Client = Depends(get_supabase),
                       user_id: str = Depends(get_user_id)):
    require_admin(supabase, user_id)
    q = supabase.table("ai_generated_questions").select("*").eq("id", qid).execute()
    if not q.data:
        raise HTTPException(404, "Question not found")
    row = q.data[0]
    bank_id = None
    if payload.status == "approved" and payload.publish_to_bank:
        ins = supabase.table("question_bank").insert({
            "exam_id": row.get("exam_id"), "subject_id": row.get("subject_id"),
            "topic": row.get("topic"), "question_text": row["question_text"],
            "options": row["options"],
            "correct_answer": str(row.get("correct_option")),
            "explanation": row.get("explanation"),
            "source_reference": row.get("source_reference") or f"ai:{qid}",
            "is_verified": True,
        }).execute()
        bank_id = (ins.data or [{}])[0].get("id")
    res = supabase.table("ai_generated_questions").update({
        "status": payload.status, "reviewed_by": user_id, "review_note": payload.note,
        "published_question_bank_id": bank_id,
    }).eq("id", qid).execute()
    return res.data[0]


# ---------- personal student analyzer (Phase 7) ----------

@router.get("/api/ai/my-analysis")
def my_analysis(supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    """Weak areas from REAL answer data + LLM study plan (stored as draft)."""
    if not _emb():
        raise HTTPException(503, "OpenAI is not configured")
    perf = supabase.table("test_attempts").select("id").eq("user_id", user_id) \
        .not_.is_("submitted_at", "null").limit(50).execute().data or []
    if len(perf) < 2:
        raise HTTPException(400, "Attempt at least 2 tests first — analysis needs real data")
    att_ids = [a["id"] for a in perf]
    answers = []
    for i in range(0, len(att_ids), 100):
        answers += supabase.table("student_answers").select(
            "question_id,selected_option"
        ).in_("attempt_id", att_ids[i:i + 100]).not_.is_("selected_option", "null").execute().data or []
    qids = list({a["question_id"] for a in answers})
    # aggregate wrong answers by topic
    weak = {}
    qmap = {q["id"]: q for q in supabase.table("mock_test_questions").select(
        "id,correct_option,question_bank_id").in_("id", qids or ["00000000-0000-0000-0000-000000000000"]).execute().data or []}
    bank_ids = list({q["question_bank_id"] for q in qmap.values() if q.get("question_bank_id")})
    bmap = {b["id"]: b for b in supabase.table("question_bank").select("id,topic,subject_id").in_(
        "id", bank_ids or ["00000000-0000-0000-0000-000000000000"]).execute().data or []}
    for a in answers:
        q = qmap.get(a["question_id"])
        if not q or a.get("selected_option") is None:
            continue
        if a["selected_option"] != q.get("correct_option"):
            b = bmap.get(q.get("question_bank_id") or "", {})
            key = b.get("topic") or "General"
            weak[key] = weak.get(key, 0) + 1
    top_weak = sorted(weak.items(), key=lambda kv: -kv[1])[:10]
    if not top_weak:
        return {"weak_topics": [], "message": "No incorrect answers recorded yet."}

    prompt = f"""A student preparing for Indian government exams has these TOP weak topics (by wrong-answer count):
{top_weak}
Total tests attempted: {len(perf)}.
Create a personalized 7-day study plan as JSON:
{{"daily_plan": [{{"day": int, "focus_topic": str, "activities": [str], "practice_questions": int}}],
 "weak_topic_priority": [str], "tips": [str],
 "note": "Based only on the student's actual recorded performance data."}}"""
    raw = chat_json([{"role": "user", "content": prompt}])
    import json
    try:
        plan = json.loads(raw)
    except Exception:
        plan = {"error": "unparseable"}
    res = supabase.table("ai_predictions").insert({
        "user_id": user_id, "kind": "study_plan", "payload": plan,
        "confidence": "medium", "sources": [{"weak_topics": top_weak}],
        "status": "approved",  # personal plans are owner-visible immediately
    }).execute()
    return {"weak_topics": [{"topic": t, "wrong_count": c} for t, c in top_weak],
            "study_plan": plan, "plan_id": (res.data or [{}])[0].get("id")}


@router.get("/api/ai/my-plans")
def my_plans(supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    rows = supabase.table("ai_predictions").select("id,payload,confidence,sources,created_at") \
        .eq("user_id", user_id).eq("kind", "study_plan").order("created_at", desc=True).limit(20).execute()
    return {"plans": rows.data or []}


@router.get("/api/admin/predictions")
def list_predictions(supabase: Client = Depends(get_supabase),
                     user_id: str = Depends(get_user_id)):
    require_admin(supabase, user_id)
    return {"predictions": supabase.table("ai_predictions").select("*") \
        .eq("kind", "prediction").order("created_at", desc=True).limit(50).execute().data}
