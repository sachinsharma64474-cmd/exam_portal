"""Admin endpoints — require admin/content_manager role."""
import hashlib
from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from supabase import Client
from app.deps import get_supabase, get_user_id

router = APIRouter(prefix="/api/admin", tags=["admin"])


def require_admin(supabase: Client, user_id: str):
    res = supabase.table("user_roles").select("role").eq("user_id", user_id).execute()
    roles = {r["role"] for r in res.data or []}
    if not roles & {"admin", "content_manager"}:
        raise HTTPException(403, "Admin access required")
    return roles


@router.get("/overview")
def overview(supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    require_admin(supabase, user_id)
    def count(table):
        r = supabase.table(table).select("id", count="exact").execute()
        return r.count or 0
    return {
        "students": count("profiles"),
        "documents": count("uploaded_documents"),
        "tests": count("mock_tests"),
        "attempts": count("test_attempts"),
        "questions": count("question_bank"),
        "ai_calls_today": supabase.table("ai_usage_logs").select("id", count="exact") \
            .gte("created_at", datetime.now(timezone.utc).date().isoformat()).execute().count or 0,
    }


@router.get("/students")
def students(supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    require_admin(supabase, user_id)
    return {"students": supabase.table("profiles").select("id,email,full_name,membership,preferred_language,created_at").execute().data}


@router.get("/ai-usage")
def ai_usage(supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    require_admin(supabase, user_id)
    logs = supabase.table("ai_usage_logs").select("feature,model,prompt_tokens,completion_tokens,estimated_cost_usd,created_at,user_id").order("created_at", desc=True).limit(200).execute()
    by_feature = {}
    for l in logs.data or []:
        f = l["feature"]
        by_feature.setdefault(f, {"calls": 0, "cost": 0.0})
        by_feature[f]["calls"] += 1
        by_feature[f]["cost"] += float(l.get("estimated_cost_usd") or 0)
    return {"logs": logs.data, "by_feature": by_feature}


@router.get("/jobs")
def jobs(supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    require_admin(supabase, user_id)
    return {"documents": supabase.table("uploaded_documents").select("id,title,status,error,page_count,owner_id,created_at").order("created_at", desc=True).limit(100).execute().data}


class QuestionIn(BaseModel):
    exam_id: str | None = None
    subject_id: str | None = None
    topic: str | None = None
    question_text: str
    options: list | None = None
    correct_answer: str | None = None
    explanation: str | None = None
    source_reference: str | None = None


@router.post("/questions")
def add_question(payload: QuestionIn, supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    require_admin(supabase, user_id)
    res = supabase.table("question_bank").insert(payload.model_dump()).execute()
    supabase.table("admin_activity").insert({"admin_id": user_id, "action": "add_question"}).execute()
    return res.data


@router.post("/verify-question/{qid}")
def verify_question(qid: str, supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    require_admin(supabase, user_id)
    supabase.table("question_bank").update({"is_verified": True}).eq("id", qid).execute()
    return {"verified": True}


@router.post("/current-affairs")
def publish_affairs(payload: dict, supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    require_admin(supabase, user_id)
    payload["is_published"] = True
    payload["created_by"] = user_id
    res = supabase.table("current_affairs").insert(payload).execute()
    return res.data


@router.post("/materials")
def create_material(payload: dict, supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    require_admin(supabase, user_id)
    payload["created_by"] = user_id
    payload["is_published"] = payload.get("is_published", True)
    res = supabase.table("study_materials").insert(payload).execute()
    return res.data


@router.get("/subscriptions")
def subscriptions(supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    require_admin(supabase, user_id)
    return {"subscriptions": supabase.table("subscriptions").select("*").order("created_at", desc=True).limit(200).execute().data}
