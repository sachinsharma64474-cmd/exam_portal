"""Community previous-year paper uploads + verification status."""
import uuid
from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException, UploadFile, File, Form, BackgroundTasks
from supabase import Client
from app.deps import get_supabase, get_user_id, get_membership
from app.config import get_settings
from app.services import paper_verify

router = APIRouter(prefix="/api/papers", tags=["papers"])
settings = get_settings()

ALLOWED_MIME = {"application/pdf", "image/png", "image/jpeg"}
MAX_MB = 20


@router.post("/upload")
async def upload_paper(
    background: BackgroundTasks,
    file: UploadFile = File(...),
    exam_id: str = Form(default=""),
    exam_name: str = Form(default=""),
    year: int = Form(default=0),
    subject_id: str = Form(default=""),
    shift: str = Form(default=""),
    source_url: str = Form(default=""),
    supabase: Client = Depends(get_supabase),
    user_id: str = Depends(get_user_id),
):
    membership = get_membership(supabase, user_id)
    if membership != "premium":
        raise HTTPException(403, "Paper uploads require Premium membership")

    # Validate optional FK/format fields before hitting the DB.
    for label, val in (("exam_id", exam_id), ("subject_id", subject_id)):
        if val:
            try:
                uuid.UUID(val)
            except (ValueError, AttributeError):
                raise HTTPException(400, f"Invalid {label}")
    if year and not (1900 <= year <= 2100):
        raise HTTPException(400, "Invalid year")
    exam_name = (exam_name or "")[:300]
    shift = (shift or "")[:50]
    source_url = (source_url or "")[:1000]
    if source_url and not source_url.startswith(("http://", "https://")):
        raise HTTPException(400, "source_url must be http(s)")

    fname = (file.filename or "").lower()
    if file.content_type not in ALLOWED_MIME and not fname.endswith((".pdf", ".png", ".jpg", ".jpeg")):
        raise HTTPException(400, "Only PDF or image files are allowed")
    # Sanitize filename for storage path (strip path components & weird chars)
    import re as _re
    safe_name = _re.sub(r"[^A-Za-z0-9._-]", "_", file.filename or "upload")[:120] or "upload"

    data = await file.read()
    if len(data) / (1024 * 1024) > MAX_MB:
        raise HTTPException(413, f"File exceeds {MAX_MB} MB limit")

    sub_id = str(uuid.uuid4())
    storage_path = f"{user_id}/{sub_id}/{safe_name}"
    supabase.storage.from_("paper-uploads").upload(storage_path, data, {"content-type": file.content_type or "application/octet-stream"})

    res = supabase.table("paper_submissions").insert({
        "id": sub_id,
        "user_id": user_id,
        "exam_id": exam_id or None,
        "exam_name": exam_name or None,
        "year": year or None,
        "subject_id": subject_id or None,
        "shift": shift or None,
        "file_name": safe_name,
        "storage_path": storage_path,
        "source_url": source_url or None,
        "status": "pending",
        "next_run_at": datetime.now(timezone.utc).isoformat(),
    }).execute()
    if not res.data:
        raise HTTPException(500, "Failed to create submission")

    background.add_task(_verify_safe, supabase, sub_id)
    return {"submission_id": sub_id, "status": "pending"}


def _verify_safe(supabase: Client, sub_id: str):
    """Fast path: claim the job ourselves so the worker won't double-run it."""
    from app.services import jobs
    if not jobs.claim_pending(supabase, "paper_submissions", sub_id):
        return  # worker already owns it
    try:
        paper_verify.run_verification(supabase, sub_id)
    except Exception as e:
        jobs.release_for_retry(supabase, "paper_submissions", sub_id, 1, 3)


@router.get("/mine")
def my_submissions(supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    res = supabase.table("paper_submissions").select(
        "id,exam_name,year,subject_id,shift,file_name,status,detected_exam,detected_year,created_at"
    ).eq("user_id", user_id).order("created_at", desc=True).execute()
    return {"submissions": res.data or []}


@router.get("/{sub_id}")
def get_submission(sub_id: str, supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    sub = supabase.table("paper_submissions").select("*").eq("id", sub_id).single().execute().data
    if not sub or (sub["user_id"] != user_id and not _is_admin(supabase, user_id)):
        raise HTTPException(404, "Submission not found")
    ver = supabase.table("paper_verifications").select("*").eq("submission_id", sub_id).order("created_at", desc=True).execute()
    return {"submission": sub, "verifications": ver.data or []}


@router.delete("/{sub_id}")
def delete_submission(sub_id: str, supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    sub = supabase.table("paper_submissions").select("user_id,storage_path,status").eq("id", sub_id).single().execute().data
    if not sub or sub["user_id"] != user_id:
        raise HTTPException(404, "Submission not found")
    if sub["status"] == "verified":
        raise HTTPException(400, "Verified papers cannot be deleted by the uploader")
    if sub.get("storage_path"):
        supabase.storage.from_("paper-uploads").remove([sub["storage_path"]])
    supabase.table("paper_submissions").delete().eq("id", sub_id).eq("user_id", user_id).execute()
    return {"deleted": True}


def _is_admin(supabase: Client, user_id: str) -> bool:
    res = supabase.table("user_roles").select("role").eq("user_id", user_id).execute()
    return bool({r["role"] for r in res.data or []} & {"admin", "content_manager"})
