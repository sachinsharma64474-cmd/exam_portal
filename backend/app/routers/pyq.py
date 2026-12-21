"""Previous-year question analyzer: verified frequency, grouping, similar-question practice."""
import hashlib
import json
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from supabase import Client
from app.deps import get_supabase, get_user_id, check_ai_quota, rate_limit_user
from app.config import get_settings
from app.services import ai as ai_service
from app.routers.admin import require_admin

router = APIRouter(prefix="/api/pyq", tags=["pyq"])
settings = get_settings()


def _norm(text: str) -> str:
    return " ".join(text.lower().split())


@router.post("/import")
def import_paper(paper: dict, supabase: Client = Depends(get_supabase),
                 user_id: str = Depends(rate_limit_user("pyq_import", 30, 3600))):
    """Admin/content-manager import of verified PYQ entries.
    paper = {exam_id, subject_id, year, paper_reference, questions: [{question_text, options, correct_answer, explanation, topic, page_number}]}
    Detects exact duplicates via normalized-text hash."""
    require_admin(supabase, user_id)
    questions = paper.get("questions") or []
    if not isinstance(questions, list) or len(questions) > 500:
        raise HTTPException(400, "questions must be a list of at most 500 items")
    for q in questions:
        if not isinstance(q, dict) or not (q.get("question_text") or "").strip():
            raise HTTPException(400, "Each question requires question_text")
    rows = []
    occ_rows = []
    for q in questions:
        h = hashlib.sha256(_norm(q["question_text"]).encode()).hexdigest()[:32]
        existing = supabase.table("question_bank").select("id").eq("exam_id", paper["exam_id"]) \
            .filter("question_text", "ilike", q["question_text"][:80]).execute()
        # exact duplicate: same normalized text -> reuse existing bank row
        bank_id = None
        for cand in existing.data or []:
            full = supabase.table("question_bank").select("question_text").eq("id", cand["id"]).single().execute()
            if full.data and _norm(full.data["question_text"]) == _norm(q["question_text"]):
                bank_id = cand["id"]
                break
        if not bank_id:
            ins = supabase.table("question_bank").insert({
                "exam_id": paper.get("exam_id"), "subject_id": paper.get("subject_id"),
                "topic": q.get("topic"), "question_text": q["question_text"],
                "options": q.get("options"), "correct_answer": q.get("correct_answer"),
                "explanation": q.get("explanation"), "source_reference": paper.get("paper_reference"),
                "is_verified": True,
            }).execute()
            bank_id = ins.data[0]["id"]
        occ_rows.append({
            "question_bank_id": bank_id, "year": paper["year"],
            "paper_reference": paper.get("paper_reference"), "page_number": q.get("page_number"),
        })
    if occ_rows:
        supabase.table("question_occurrences").upsert(occ_rows, on_conflict="question_bank_id,year,paper_reference").execute()
    return {"imported_occurrences": len(occ_rows)}


@router.get("/frequent")
def frequent_questions(exam_id: str | None = None, subject_id: str | None = None,
                       min_years: int = 1, supabase: Client = Depends(get_supabase),
                       user_id: str = Depends(get_user_id)):
    """Questions verified to appear in >= min_years distinct years."""
    min_years = max(1, min(int(min_years or 1), 20))
    q = supabase.table("question_bank").select("id,question_text,options,correct_answer,explanation,topic,subject_id,exam_id") \
        .order("created_at", desc=True).limit(3000)
    if exam_id:
        q = q.eq("exam_id", exam_id)
    if subject_id:
        q = q.eq("subject_id", subject_id)
    qs = q.execute().data or []
    out = []
    # Batch-fetch all occurrences in chunks — avoids one query per question.
    occ_by_q: dict[str, list] = {}
    ids = [item["id"] for item in qs]
    for i in range(0, len(ids), 400):
        chunk = ids[i:i + 400]
        occ_rows = supabase.table("question_occurrences") \
            .select("question_bank_id,year,paper_reference,page_number") \
            .in_("question_bank_id", chunk).execute().data or []
        for o in occ_rows:
            occ_by_q.setdefault(o["question_bank_id"], []).append(o)
    for item in qs:
        occ = occ_by_q.get(item["id"], [])
        years = sorted({o["year"] for o in occ})
        if len(years) >= min_years:
            out.append({**item, "years": years, "occurrences": occ,
                        "frequency": len(years),
                        "repetition_type": "exact" if len(years) > 1 else "single"})
    out.sort(key=lambda x: -x["frequency"])
    return {"questions": out[:100]}


@router.get("/groups")
def question_groups(exam_id: str | None = None, supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    """Similar-question groups. Populated by AI dedup job (see services/dedup.py)."""
    q = supabase.table("question_groups").select("id,question_bank_id,group_key,relation_type").limit(500)
    if exam_id:
        # question_groups has no exam_id column — resolve via question_bank.
        bank_ids = [r["id"] for r in supabase.table("question_bank").select("id") \
            .eq("exam_id", exam_id).limit(5000).execute().data or []]
        if not bank_ids:
            return {"groups": [], "note": "No questions for this exam yet."}
        q = q.in_("question_bank_id", bank_ids[:500])
    res = q.execute().data or []
    if not res:
        return {"groups": [], "note": "Run the deduplication job to group similar questions."}
    return {"groups": res}


class SimilarRequest(BaseModel):
    question_text: str = Field(min_length=5, max_length=4000)
    subject: str | None = Field(default=None, max_length=200)
    count: int = Field(default=5, ge=1, le=20)
    language: str = "hinglish"


@router.post("/similar-practice")
def similar_practice(req: SimilarRequest, supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    """Generate practice questions similar to a PYQ (concept-level, not copied)."""
    check_ai_quota(supabase, user_id)
    if not ai_service.embeddings_available():
        raise HTTPException(503, "OPENAI_API_KEY not configured on server")
    prompt = (
        f"A student practiced this previous-year question: {req.question_text}\n"
        + (f"Subject: {req.subject}\n" if req.subject else "")
        + f"Generate {req.count} NEW practice MCQs testing the SAME underlying concept "
        "with different wording and numbers. Do NOT copy the original question. "
        f"Respond in {req.language}. Output JSON: "
        '{"questions": [{"question": str, "options": [str], "correct_option": int, "explanation": str}]}'
    )
    raw = ai_service.chat_json([{"role": "system", "content": prompt}, {"role": "user", "content": "Generate practice questions."}])
    try:
        return json.loads(raw)
    except Exception:
        return {"questions": []}
