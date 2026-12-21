import json
from datetime import date, timedelta
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from supabase import Client
from app.deps import get_supabase, get_user_id, check_ai_quota, rate_limit_user
from app.config import get_settings
from app.services import ai as ai_service

router = APIRouter(prefix="/api/chat", tags=["chat"])
settings = get_settings()

SYSTEM_PROMPT = (
    "You are ExamPath AI, a friendly personal teacher for Indian government exam aspirants "
    "(MP Patwari, MPPSC, MP Police, MPESB, SSC, Railway). "
    "Answer in simple language. If the student chooses Hindi or Hinglish, respond in that language. "
    "When answering from a document, cite page numbers like [p.12]. "
    "If the answer is not in the provided document, say so clearly. "
    "Never present AI answers as official government information. "
    "For math, show step-by-step working. Keep answers concise and exam-focused."
)


def _retrieve(supabase: Client, doc_id: str, query: str, k: int = 8) -> list[dict]:
    if ai_service.embeddings_available():
        try:
            emb = ai_service.embed([query])[0]
            res = supabase.rpc("match_document_chunks", {
                "query_embedding": emb, "match_document_id": doc_id, "match_count": k,
            }).execute()
            if res.data:
                return res.data
        except Exception:
            pass
    res = supabase.rpc("search_document_chunks", {
        "match_document_id": doc_id, "query_text": query, "match_count": k,
    }).execute()
    return res.data or []


class ChatRequest(BaseModel):
    session_id: str | None = None
    message: str = Field(min_length=1, max_length=8000)
    document_id: str | None = None
    language: str = "hinglish"


@router.post("")
def chat(req: ChatRequest, supabase: Client = Depends(get_supabase),
         user_id: str = Depends(rate_limit_user("chat", 120, 3600))):
    check_ai_quota(supabase, user_id)
    if not ai_service.embeddings_available():
        raise HTTPException(503, "OPENAI_API_KEY not configured on server")

    # Resolve/create session
    if req.session_id:
        sess = supabase.table("chat_sessions").select("id").eq("id", req.session_id).eq("user_id", user_id).single().execute()
        if not sess.data:
            raise HTTPException(404, "Session not found")
        session_id = req.session_id
    else:
        res = supabase.table("chat_sessions").insert({
            "user_id": user_id, "title": req.message[:60],
            "language": req.language, "document_id": req.document_id,
        }).execute()
        session_id = res.data[0]["id"]

    # Retrieve context if a document is attached
    context = ""
    sources = []
    if req.document_id:
        # ownership check
        doc = supabase.table("uploaded_documents").select("owner_id").eq("id", req.document_id).eq("owner_id", user_id).single().execute()
        if not doc.data:
            raise HTTPException(403, "Document not accessible")
        chunks = _retrieve(supabase, req.document_id, req.message)
        if chunks:
            context = "\n\n".join(
                f"[Source p.{c['page_number']}] {c['content']}" for c in chunks
            )
            sources = [{"page": c["page_number"], "snippet": c["content"][:200]} for c in chunks]
        else:
            context = "(No relevant sections found in the document for this question.)"

    # Load recent history (last 10 messages)
    hist = supabase.table("chat_messages").select("role,content").eq("session_id", session_id) \
        .order("created_at", desc=True).limit(10).execute().data or []
    history = [{"role": m["role"], "content": m["content"]} for m in reversed(hist)]

    sys = SYSTEM_PROMPT + f"\nStudent language preference: {req.language}."
    if context:
        sys += f"\n\nRelevant document excerpts:\n{context}"

    messages = [{"role": "system", "content": sys}] + history + [{"role": "user", "content": req.message}]
    answer = ai_service.chat(messages)

    supabase.table("chat_messages").insert([
        {"session_id": session_id, "role": "user", "content": req.message},
        {"session_id": session_id, "role": "assistant", "content": answer, "sources": sources or None},
    ]).execute()
    from datetime import datetime, timezone
    supabase.table("chat_sessions").update({"updated_at": datetime.now(timezone.utc).isoformat()}).eq("id", session_id).execute()

    try:
        supabase.table("ai_usage_logs").insert({
            "user_id": user_id, "feature": "chatbot", "model": settings.openai_model,
            "document_id": req.document_id,
        }).execute()
    except Exception:
        pass

    return {"session_id": session_id, "answer": answer, "sources": sources}


@router.get("/sessions")
def list_sessions(supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    res = supabase.table("chat_sessions").select("id,title,language,document_id,created_at,updated_at") \
        .eq("user_id", user_id).order("updated_at", desc=True).execute()
    return {"sessions": res.data}


@router.get("/sessions/{session_id}/messages")
def session_messages(session_id: str, supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    sess = supabase.table("chat_sessions").select("id").eq("id", session_id).eq("user_id", user_id).single().execute()
    if not sess.data:
        raise HTTPException(404, "Session not found")
    msgs = supabase.table("chat_messages").select("role,content,sources,created_at") \
        .eq("session_id", session_id).order("created_at").execute()
    return {"messages": msgs.data}


@router.delete("/sessions/{session_id}")
def delete_session(session_id: str, supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    supabase.table("chat_sessions").delete().eq("id", session_id).eq("user_id", user_id).execute()
    return {"deleted": True}


# ---------- Study planner ----------
class PlanRequest(BaseModel):
    exam_name: str = Field(min_length=1, max_length=200)
    exam_date: str | None = Field(default=None, max_length=40)
    hours_per_day: float = Field(default=4, ge=0.5, le=24)
    weak_subjects: list[str] = Field(default=[], max_length=20)
    language: str = "hinglish"
    plan_type: str = "30"  # 7 | 30 | 60


@router.post("/plan")
def study_plan(req: PlanRequest, supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    check_ai_quota(supabase, user_id)
    if not ai_service.embeddings_available():
        raise HTTPException(503, "OPENAI_API_KEY not configured on server")
    days = {"7": 7, "30": 30, "60": 60}.get(req.plan_type, 30)
    prompt = (
        f"Create a {days}-day study plan for {req.exam_name} exam"
        + (f" on {req.exam_date}." if req.exam_date else ".")
        + f" Student can study {req.hours_per_day} hours/day. "
        + (f"Weak subjects needing extra revision: {', '.join(req.weak_subjects)}. " if req.weak_subjects else "")
        + f"Respond in {req.language}. Output JSON: "
        '{"days": [{"day": int, "focus": str, "tasks": [str], "hours": float}]}'
    )
    raw = ai_service.chat_json([{"role": "system", "content": prompt}, {"role": "user", "content": "Create the plan."}])
    try:
        content = json.loads(raw)
    except json.JSONDecodeError:
        content = {"days": []}
    return content


# ---------- Interactive practice ----------
class PracticeRequest(BaseModel):
    subject: str | None = Field(default=None, max_length=200)
    exam_id: str | None = None
    count: int = Field(default=5, ge=1, le=20)
    difficulty: str = Field(default="medium", max_length=20)
    language: str = "hinglish"


@router.post("/practice-question")
def practice_question(req: PracticeRequest, supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    check_ai_quota(supabase, user_id)
    if not ai_service.embeddings_available():
        raise HTTPException(503, "OPENAI_API_KEY not configured on server")
    scope = f"subject '{req.subject}'" if req.subject else "general government exam syllabus (MP Patwari/MPPSC)"
    prompt = (
        f"Generate ONE {req.difficulty} difficulty MCQ for {scope}. "
        f"Respond in {req.language}. Output JSON: "
        '{"question": str, "options": [str x4], "correct_option": int, "explanation": str}'
    )
    raw = ai_service.chat_json([{"role": "system", "content": prompt}, {"role": "user", "content": "Generate the question."}])
    try:
        return json.loads(raw)
    except json.JSONDecodeError:
        return {"question": raw, "options": [], "correct_option": 0, "explanation": ""}


class CheckAnswerRequest(BaseModel):
    question: str = Field(max_length=8000)
    options: list[str] = Field(max_length=10)
    correct_option: int = Field(ge=0, le=10)
    student_answer: int = Field(ge=0, le=10)
    explanation: str = Field(default="", max_length=8000)
    language: str = "hinglish"


@router.post("/check-answer")
def check_answer(req: CheckAnswerRequest, supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    check_ai_quota(supabase, user_id)
    correct = req.student_answer == req.correct_option
    feedback_prompt = (
        f"A student answered an MCQ. Student chose option {req.student_answer}, "
        f"correct answer is option {req.correct_option}. "
        f"Question: {req.question}\nOptions: {req.options}\nExplanation: {req.explanation}\n"
        f"Respond in {req.language}. Give brief feedback: state correct/incorrect, "
        "explain why the correct answer is right, and one tip to remember."
    )
    if ai_service.embeddings_available():
        feedback = ai_service.chat([{"role": "user", "content": feedback_prompt}])
    else:
        feedback = "Correct!" if correct else "Incorrect — review the explanation."
    return {"correct": correct, "feedback": feedback}
