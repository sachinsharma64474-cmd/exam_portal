from fastapi import APIRouter, Depends
from supabase import Client
from app.deps import get_supabase, get_user_id

router = APIRouter(prefix="/api", tags=["content"])


@router.get("/exams")
def exams(supabase: Client = Depends(get_supabase)):
    return {"exams": supabase.table("exams").select("*").eq("is_active", True).execute().data}


@router.get("/exams/{exam_slug}/subjects")
def subjects(exam_slug: str, supabase: Client = Depends(get_supabase)):
    exam = supabase.table("exams").select("id").eq("slug", exam_slug).single().execute()
    if not exam.data:
        return {"subjects": []}
    subs = supabase.table("subjects").select("*").eq("exam_id", exam.data["id"]).order("order_index").execute()
    return {"subjects": subs.data}


@router.get("/chapters")
def chapters(subject_id: str | None = None, supabase: Client = Depends(get_supabase)):
    q = supabase.table("chapters").select("*").order("order_index")
    if subject_id:
        q = q.eq("subject_id", subject_id)
    return {"chapters": q.execute().data}


@router.get("/materials")
def materials(exam_id: str | None = None, subject_id: str | None = None, chapter_id: str | None = None,
              language: str | None = None, q: str | None = None,
              supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    query = supabase.table("study_materials").select("*").eq("is_published", True)
    if exam_id:
        query = query.eq("exam_id", exam_id)
    if subject_id:
        query = query.eq("subject_id", subject_id)
    if chapter_id:
        query = query.eq("chapter_id", chapter_id)
    if language:
        query = query.eq("language", language)
    if q:
        query = query.ilike("title", f"%{q}%")
    return {"materials": query.order("created_at", desc=True).limit(100).execute().data}


@router.get("/current-affairs")
def current_affairs(category: str | None = None, supabase: Client = Depends(get_supabase)):
    query = supabase.table("current_affairs").select("*").eq("is_published", True).order("published_on", desc=True).limit(50)
    if category:
        query = query.eq("category", category)
    return {"items": query.execute().data}
