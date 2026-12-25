"""AI Previous Year Paper Analyzer — private per-student PYQ analysis.

Students upload their own previous-year paper PDFs; the backend extracts
questions, computes real frequency statistics, ranks topic importance, and
generates revision outputs. All statistics are computed from extracted rows —
the AI never invents frequencies, years, or repetitions.
"""
import re
import uuid
from datetime import datetime, timezone

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, UploadFile, File, Form
from pydantic import BaseModel, Field
from supabase import Client

from app.deps import get_supabase, get_user_id, check_ai_quota, get_membership, rate_limit_user
from app.config import get_settings
from app.services import ai as ai_service
from app.services import pdf as pdf_service
from app.services import pyq_analysis
from app.routers.notes_gen import _allowed_memberships

router = APIRouter(prefix="/api/pyq-analysis", tags=["pyq-analyzer"])
settings = get_settings()

YEAR_RE = re.compile(r"\b(19|20)\d{2}\b")
VALID_OUTPUTS = {"short", "detailed", "mcq", "practice", "revision"}
MAX_PAPERS_PER_SET = 10


def _now():
    return datetime.now(timezone.utc).isoformat()


def _owned_set(supabase: Client, set_id: str, user_id: str):
    res = supabase.table("pyq_analysis_sets").select("*").eq("id", set_id).eq("owner_id", user_id).single().execute()
    if not res.data:
        raise HTTPException(404, "Analysis not found")
    return res.data


def _check_access(supabase: Client, user_id: str):
    check_ai_quota(supabase, user_id)
    if get_membership(supabase, user_id).lower() not in _allowed_memberships():
        raise HTTPException(403, "PYQ analysis requires an eligible membership plan")
    if not ai_service.chat_available():
        raise HTTPException(503, "No AI provider configured on server")


@router.post("/sets")
async def create_set(
    background: BackgroundTasks,
    files: list[UploadFile] = File(...),
    exam_id: str = Form(default=""),
    document_id: str = Form(default=""),  # optional textbook/syllabus PDF for comparison
    language: str = Form(default="hinglish"),
    title: str = Form(default=""),
    supabase: Client = Depends(get_supabase),
    user_id: str = Depends(rate_limit_user("pyq_analysis", 10, 3600)),
):
    """Create an analysis set from one or more previous-year paper PDFs."""
    _check_access(supabase, user_id)

    if not files:
        raise HTTPException(400, "Upload at least one PDF")
    if len(files) > MAX_PAPERS_PER_SET:
        raise HTTPException(400, f"Maximum {MAX_PAPERS_PER_SET} papers per analysis")
    if language not in ("hi", "en", "hinglish"):
        raise HTTPException(400, "Invalid language")
    for label, val in (("exam_id", exam_id), ("document_id", document_id)):
        if val:
            try:
                uuid.UUID(val)
            except (ValueError, AttributeError, TypeError):
                raise HTTPException(400, f"Invalid {label}")
    if document_id:
        doc = supabase.table("uploaded_documents").select("id,owner_id,status") \
            .eq("id", document_id).eq("owner_id", user_id).single().execute()
        if not doc.data:
            raise HTTPException(404, "Textbook document not found")
        if doc.data.get("status") != "completed":
            raise HTTPException(400, "Textbook is still processing — try again later")

    # validate all files before writing anything
    prepared = []
    for f in files:
        fname = f.filename or "paper.pdf"
        if f.content_type != "application/pdf" and not fname.lower().endswith(".pdf"):
            raise HTTPException(400, f"Only PDF files are allowed ({fname})")
        data = await f.read()
        if len(data) / (1024 * 1024) > settings.max_pdf_mb:
            raise HTTPException(413, f"{fname} exceeds {settings.max_pdf_mb} MB limit")
        if len(data) < 1024:
            raise HTTPException(400, f"{fname} appears to be empty or corrupted")
        prepared.append((f, fname, data))

    set_id = str(uuid.uuid4())
    gen = supabase.table("pyq_analysis_sets").insert({
        "id": set_id,
        "owner_id": user_id,
        "exam_id": exam_id or None,
        "document_id": document_id or None,
        "title": (title or "")[:300] or None,
        "language": language,
        "status": "processing",
        "stage": "Uploading papers",
    }).execute()
    if not gen.data:
        raise HTTPException(500, "Failed to create analysis")

    for f, fname, data in prepared:
        safe = re.sub(r"[^A-Za-z0-9._-]", "_", fname)[:120] or "paper.pdf"
        path = f"pyq/{user_id}/{set_id}/{safe}"
        try:
            supabase.storage.from_("documents").upload(path, data, {"content-type": "application/pdf"})
        except Exception:
            # path may already exist if retried — reuse it
            pass
        years = [int(m.group(0)) for m in YEAR_RE.finditer(fname)]
        paper = supabase.table("pyq_papers").insert({
            "set_id": set_id, "owner_id": user_id,
            "title": safe.rsplit(".", 1)[0][:300],
            "year": max(years) if years else None,
            "file_name": safe, "storage_path": path,
            "status": "pending",
        }).execute()
        if not paper.data:
            raise HTTPException(500, "Failed to register paper")

    background.add_task(pyq_analysis.process_set, supabase, set_id)
    return {"set_id": set_id, "status": "processing", "papers": len(prepared)}


@router.get("/sets")
def list_sets(supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    res = supabase.table("pyq_analysis_sets").select(
        "id,title,exam_id,language,status,stage,error,stats,report_status,created_at"
    ).eq("owner_id", user_id).order("created_at", desc=True).limit(50).execute()
    return {"sets": res.data or []}


@router.get("/sets/{set_id}")
def get_set(set_id: str, supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    s = _owned_set(supabase, set_id, user_id)
    papers = supabase.table("pyq_papers").select(
        "id,title,year,file_name,page_count,status,question_count,error,created_at"
    ).eq("set_id", set_id).order("created_at").execute().data or []
    topics = supabase.table("pyq_topic_stats").select(
        "id,topic,chapter,question_count,paper_count,year_count,years,priority,reasoning,definitions,formulas,patterns"
    ).eq("set_id", set_id).execute().data or []
    rank = {"high": 0, "medium": 1, "low": 2}
    topics.sort(key=lambda t: (rank.get(t.get("priority"), 3), -(t.get("paper_count") or 0)))
    report_keys = sorted((s.get("report") or {}).keys())
    return {
        "set": {k: s.get(k) for k in (
            "id", "title", "exam_id", "document_id", "language", "status", "stage",
            "error", "ai_provider", "ai_model", "stats", "report_status", "created_at", "updated_at")},
        "papers": papers,
        "topics": topics,
        "report_keys": report_keys,
        "report": s.get("report") or {},
    }


@router.get("/sets/{set_id}/questions")
def list_questions(
    set_id: str,
    topic: str | None = None,
    repeated: bool | None = None,
    question_type: str | None = None,
    page: int = 1,
    page_size: int = 20,
    supabase: Client = Depends(get_supabase),
    user_id: str = Depends(get_user_id),
):
    _owned_set(supabase, set_id, user_id)
    page = max(1, page)
    page_size = min(max(1, page_size), 50)
    q = supabase.table("pyq_questions").select(
        "id,question_type,question_text,options,answer,explanation,topic,page_number,year,paper_title,is_repeated,repeat_years,created_at",
        count="exact",
    ).eq("set_id", set_id).eq("owner_id", user_id).order("created_at").range(
        (page - 1) * page_size, page * page_size - 1)
    if topic:
        q = q.eq("topic", topic)
    if repeated is not None:
        q = q.eq("is_repeated", repeated)
    if question_type in ("pyq", "practice"):
        q = q.eq("question_type", question_type)
    res = q.execute()
    return {"questions": res.data or [], "total": res.count or 0, "page": page, "page_size": page_size}


class OutputsIn(BaseModel):
    outputs: list[str] = Field(max_length=10)
    mcq_count: int = Field(default=10, ge=1, le=50)


@router.post("/sets/{set_id}/outputs")
def generate_outputs(
    set_id: str,
    payload: OutputsIn,
    background: BackgroundTasks,
    supabase: Client = Depends(get_supabase),
    user_id: str = Depends(rate_limit_user("pyq_outputs", 20, 3600)),
):
    """Generate revision outputs (notes/MCQs/practice/revision) for a completed analysis."""
    s = _owned_set(supabase, set_id, user_id)
    _check_access(supabase, user_id)
    if s.get("status") != "completed":
        raise HTTPException(400, "Analysis must complete before generating outputs")
    if s.get("report_status") == "processing":
        raise HTTPException(409, "Outputs are already being generated")
    outputs = [o for o in payload.outputs if o in VALID_OUTPUTS]
    if not outputs:
        raise HTTPException(400, "Select at least one output type")
    background.add_task(pyq_analysis.generate_outputs, supabase, set_id, outputs, payload.mcq_count)
    return {"set_id": set_id, "report_status": "processing"}


class PaperPatch(BaseModel):
    title: str | None = Field(default=None, max_length=300)
    year: int | None = None


@router.patch("/papers/{paper_id}")
def update_paper(paper_id: str, payload: PaperPatch,
                 supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    paper = supabase.table("pyq_papers").select("id,set_id,owner_id") \
        .eq("id", paper_id).eq("owner_id", user_id).single().execute()
    if not paper.data:
        raise HTTPException(404, "Paper not found")
    _owned_set(supabase, paper.data["set_id"], user_id)
    updates = {}
    if payload.title is not None:
        updates["title"] = payload.title[:300]
    if payload.year is not None:
        if not (1900 <= payload.year <= 2100):
            raise HTTPException(400, "Invalid year")
        updates["year"] = payload.year
    if updates:
        supabase.table("pyq_papers").update(updates).eq("id", paper_id).execute()
        # year lives on question rows too — keep them in sync for stats accuracy
        if "year" in updates:
            supabase.table("pyq_questions").update({"year": updates["year"]}) \
                .eq("paper_id", paper_id).execute()
    return {"updated": True}


@router.delete("/sets/{set_id}")
def delete_set(set_id: str, supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    s = _owned_set(supabase, set_id, user_id)
    papers = supabase.table("pyq_papers").select("storage_path").eq("set_id", set_id).execute().data or []
    paths = [p["storage_path"] for p in papers if p.get("storage_path")]
    if paths:
        try:
            supabase.storage.from_("documents").remove(paths)
        except Exception:
            pass
    supabase.table("pyq_analysis_sets").delete().eq("id", set_id).eq("owner_id", user_id).execute()
    return {"deleted": True}
