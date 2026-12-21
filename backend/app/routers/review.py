"""Admin review queue: paper submissions, research jobs/findings, PYQ corrections."""
from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException, BackgroundTasks
from pydantic import BaseModel
from supabase import Client
from app.deps import get_supabase, get_user_id
from app.routers.admin import require_admin
from app.services import research as research_service

router = APIRouter(prefix="/api/admin", tags=["admin-review"])


# ---------- dashboard stats ----------

@router.get("/dashboard")
def admin_dashboard(supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    require_admin(supabase, user_id)

    def count(table, **filters):
        q = supabase.table(table).select("id", count="exact")
        for k, v in filters.items():
            q = q.eq(k, v)
        return q.execute().count or 0

    papers_by_status = {}
    for st in ("pending", "processing", "verified", "needs_review", "rejected"):
        papers_by_status[st] = count("paper_submissions", status=st)

    jobs_by_status = {}
    for st in ("pending", "processing", "completed", "failed"):
        jobs_by_status[st] = count("research_jobs", status=st)

    recent = supabase.table("audit_logs").select("*").order("created_at", desc=True).limit(10).execute().data or []
    recent_jobs = supabase.table("research_jobs").select("id,job_type,status,error,items_found,items_verified,created_at") \
        .order("created_at", desc=True).limit(10).execute().data or []

    return {
        "papers": {"total": sum(papers_by_status.values()), **papers_by_status},
        "research_jobs": jobs_by_status,
        "questions": count("question_bank"),
        "verified_questions": count("question_bank", is_verified=True),
        "findings_review": count("research_findings", verification_status="needs_review"),
        "recent_activity": recent,
        "recent_jobs": recent_jobs,
    }


# ---------- paper review ----------

@router.get("/papers")
def list_papers(status: str | None = None, exam_id: str | None = None, year: int | None = None,
               q: str | None = None, date_from: str | None = None, date_to: str | None = None,
               page: int = 1, page_size: int = 25,
               supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    require_admin(supabase, user_id)
    query = supabase.table("paper_submissions").select(
        "id,user_id,exam_id,exam_name,year,subject_id,shift,file_name,status,detected_exam,detected_year,created_at",
        count="exact")
    if status:
        query = query.eq("status", status)
    if exam_id:
        query = query.eq("exam_id", exam_id)
    if year:
        query = query.eq("year", year)
    if q:
        # Sanitize: PostgREST or_() syntax breaks (or is injectable) if the
        # term contains commas/parens/dots. Strip them and cap length.
        safe_q = "".join(ch for ch in q if ch not in "(),.%*\\")[:100]
        if safe_q:
            query = query.or_(f"file_name.ilike.%{safe_q}%,exam_name.ilike.%{safe_q}%,detected_exam.ilike.%{safe_q}%")
    if date_from:
        query = query.gte("created_at", date_from)
    if date_to:
        query = query.lte("created_at", date_to + "T23:59:59")
    page = max(1, page)
    page_size = min(100, max(1, page_size))
    res = query.order("created_at", desc=True).range((page - 1) * page_size, page * page_size - 1).execute()
    return {"papers": res.data or [], "total": res.count or 0, "page": page, "page_size": page_size}


@router.get("/papers/{sub_id}")
def paper_detail(sub_id: str, supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    """Full review view: submission + all verification reports + extracted questions + signed PDF URL."""
    require_admin(supabase, user_id)
    sub = supabase.table("paper_submissions").select("*").eq("id", sub_id).single().execute().data
    if not sub:
        raise HTTPException(404, "Submission not found")
    vers = supabase.table("paper_verifications").select("*").eq("submission_id", sub_id) \
        .order("created_at", desc=True).execute().data or []
    url = None
    if sub.get("storage_path"):
        try:
            signed = supabase.storage.from_("paper-uploads").create_signed_url(sub["storage_path"], 3600)
            url = signed.get("signedURL") or signed.get("signed_url")
        except Exception:
            url = None
    return {"submission": sub, "verifications": vers, "pdf_url": url}


@router.delete("/papers/{sub_id}")
def delete_paper(sub_id: str, supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    require_admin(supabase, user_id)
    sub = supabase.table("paper_submissions").select("id,storage_path").eq("id", sub_id).single().execute().data
    if not sub:
        raise HTTPException(404, "Submission not found")
    if sub.get("storage_path"):
        try:
            supabase.storage.from_("paper-uploads").remove([sub["storage_path"]])
        except Exception:
            pass
    supabase.table("paper_submissions").delete().eq("id", sub_id).execute()
    supabase.table("audit_logs").insert({
        "actor_id": user_id, "action": "paper_deleted",
        "entity_type": "paper_submission", "entity_id": sub_id, "payload": {},
    }).execute()
    return {"deleted": True}


class ReviewIn(BaseModel):
    action: str  # verify | reject | needs_review
    notes: str = ""


@router.post("/papers/{sub_id}/review")
def review_paper(sub_id: str, payload: ReviewIn, background: BackgroundTasks,
                 supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    require_admin(supabase, user_id)
    if payload.action not in ("verify", "reject", "needs_review"):
        raise HTTPException(400, "action must be verify|reject|needs_review")

    status_map = {"verify": "verified", "reject": "rejected", "needs_review": "needs_review"}
    new_status = status_map[payload.action]

    sub = supabase.table("paper_submissions").select("id,status").eq("id", sub_id).single().execute().data
    if not sub:
        raise HTTPException(404, "Submission not found")

    supabase.table("paper_submissions").update({
        "status": new_status,
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }).eq("id", sub_id).execute()

    supabase.table("paper_verifications").insert({
        "submission_id": sub_id,
        "checks": {"admin_decision": {"passed": payload.action == "verify", "detail": payload.notes}},
        "status": new_status,
        "admin_notes": payload.notes,
        "reviewed_by": user_id,
        "reviewed_at": datetime.now(timezone.utc).isoformat(),
    }).execute()

    supabase.table("audit_logs").insert({
        "actor_id": user_id, "action": f"paper_{payload.action}",
        "entity_type": "paper_submission", "entity_id": sub_id,
        "payload": {"notes": payload.notes},
    }).execute()
    return {"status": new_status}


# ---------- research agent ----------

class ResearchJobIn(BaseModel):
    job_type: str = "pyq_search"
    exam_id: str | None = None
    query: str = ""
    schedule: str = "manual"


@router.post("/research/jobs")
def create_research_job(payload: ResearchJobIn, background: BackgroundTasks,
                        supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    require_admin(supabase, user_id)
    if payload.schedule not in ("manual", "daily", "weekly"):
        raise HTTPException(400, "schedule must be manual|daily|weekly")
    job = research_service.schedule_job(
        supabase, payload.job_type, payload.exam_id,
        params={"query": payload.query}, schedule=payload.schedule)
    if not job:
        raise HTTPException(500, "Failed to create job")
    background.add_task(_run_research_safe, supabase, job["id"])
    return job


def _run_research_safe(supabase: Client, job_id: str):
    from app.services import jobs
    if not jobs.claim_pending(supabase, "research_jobs", job_id):
        return  # worker already owns it
    try:
        research_service.run_research_job(supabase, job_id)
        # recurring schedules are re-queued by the worker path; mirror here
        job = supabase.table("research_jobs").select("schedule").eq("id", job_id).single().execute().data or {}
        if job.get("schedule") in ("daily", "weekly"):
            from datetime import timedelta
            days = 1 if job["schedule"] == "daily" else 7
            supabase.table("research_jobs").update({
                "status": "pending",
                "next_run_at": (datetime.now(timezone.utc) + timedelta(days=days)).isoformat(),
                "locked_at": None,
                "finished_at": None,
            }).eq("id", job_id).execute()
    except Exception as e:
        from app.services import jobs as _j
        _j.release_for_retry(supabase, "research_jobs", job_id, 1, 3)


@router.get("/research/jobs")
def list_research_jobs(limit: int = 50,
                       supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    require_admin(supabase, user_id)
    jobs = supabase.table("research_jobs").select("*").order("created_at", desc=True).limit(limit).execute()
    sources = supabase.table("research_sources").select("*").execute()
    return {"jobs": jobs.data or [], "sources": sources.data or []}


class SourceIn(BaseModel):
    name: str
    base_url: str
    source_type: str = "web"
    allowed_use: str = "metadata_only"
    is_active: bool = True


@router.post("/research/sources")
def add_research_source(payload: SourceIn,
                        supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    require_admin(supabase, user_id)
    if not payload.base_url.startswith(("http://", "https://")):
        raise HTTPException(400, "base_url must be http(s)")
    if payload.allowed_use not in ("metadata_only", "facts", "full_text_authorized"):
        raise HTTPException(400, "invalid allowed_use")
    res = supabase.table("research_sources").insert(payload.model_dump()).execute()
    return res.data


@router.post("/research/jobs/{job_id}/retry")
def retry_research_job(job_id: str, supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    require_admin(supabase, user_id)
    job = supabase.table("research_jobs").select("id,status").eq("id", job_id).single().execute().data
    if not job:
        raise HTTPException(404, "Job not found")
    if job["status"] not in ("failed", "completed"):
        raise HTTPException(400, "Only failed or completed jobs can be retried")
    res = supabase.table("research_jobs").update({
        "status": "pending",
        "next_run_at": datetime.now(timezone.utc).isoformat(),
        "locked_at": None,
        "error": None,
        "finished_at": None,
    }).eq("id", job_id).execute()
    supabase.table("audit_logs").insert({
        "actor_id": user_id, "action": "research_job_retry",
        "entity_type": "research_jobs", "entity_id": job_id, "payload": {},
    }).execute()
    return {"status": "pending"}


@router.get("/research/findings")
def list_findings(status: str = "needs_review", limit: int = 100,
                  supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    require_admin(supabase, user_id)
    res = supabase.table("research_findings").select("*").eq("verification_status", status) \
        .order("created_at", desc=True).limit(limit).execute()
    return {"findings": res.data or []}


class FindingReviewIn(BaseModel):
    action: str  # verify | reject
    notes: str = ""


@router.post("/research/findings/{fid}/review")
def review_finding(fid: str, payload: FindingReviewIn,
                   supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    require_admin(supabase, user_id)
    if payload.action not in ("verify", "reject"):
        raise HTTPException(400, "action must be verify|reject")
    new_status = "verified" if payload.action == "verify" else "rejected"
    res = supabase.table("research_findings").update({
        "verification_status": new_status,
        "evidence": {"admin_notes": payload.notes, "reviewed_by": user_id,
                     "reviewed_at": datetime.now(timezone.utc).isoformat()},
    }).eq("id", fid).execute()
    if not res.data:
        raise HTTPException(404, "Finding not found")
    supabase.table("audit_logs").insert({
        "actor_id": user_id, "action": f"finding_{payload.action}",
        "entity_type": "research_finding", "entity_id": fid,
        "payload": {"notes": payload.notes},
    }).execute()
    return {"status": new_status}


# ---------- PYQ corrections + audit ----------

class QuestionFixIn(BaseModel):
    correct_answer: str | None = None
    explanation: str | None = None
    is_verified: bool | None = None
    notes: str = ""


@router.post("/questions/{qid}/correct")
def correct_question(qid: str, payload: QuestionFixIn,
                     supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    require_admin(supabase, user_id)
    update = {"updated_at": datetime.now(timezone.utc).isoformat()}
    if payload.correct_answer is not None:
        update["correct_answer"] = payload.correct_answer
    if payload.explanation is not None:
        update["explanation"] = payload.explanation
    if payload.is_verified is not None:
        update["is_verified"] = payload.is_verified
        update["verification_status"] = "verified" if payload.is_verified else "needs_review"
    res = supabase.table("question_bank").update(update).eq("id", qid).execute()
    if not res.data:
        raise HTTPException(404, "Question not found")
    supabase.table("audit_logs").insert({
        "actor_id": user_id, "action": "question_corrected",
        "entity_type": "question_bank", "entity_id": qid,
        "payload": {"notes": payload.notes, "fields": list(update.keys())},
    }).execute()
    return {"updated": True}


@router.get("/audit")
def audit_log(limit: int = 100, entity_type: str | None = None,
              supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    require_admin(supabase, user_id)
    q = supabase.table("audit_logs").select("*").order("created_at", desc=True).limit(limit)
    if entity_type:
        q = q.eq("entity_type", entity_type)
    return {"logs": q.execute().data or []}


# ---------- PYQ management ----------

@router.get("/questions")
def search_questions(q: str | None = None, exam_id: str | None = None,
                     verified: bool | None = None, page: int = 1, page_size: int = 25,
                     supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    require_admin(supabase, user_id)
    query = supabase.table("question_bank").select(
        "id,exam_id,subject_id,topic,question_text,correct_answer,verification_status,is_verified,shift,source_url,created_at",
        count="exact")
    if q:
        query = query.ilike("question_text", f"%{q}%")
    if exam_id:
        query = query.eq("exam_id", exam_id)
    if verified is not None:
        query = query.eq("is_verified", verified)
    page = max(1, page)
    page_size = min(100, max(1, page_size))
    res = query.order("created_at", desc=True).range((page - 1) * page_size, page * page_size - 1).execute()
    return {"questions": res.data or [], "total": res.count or 0, "page": page}


@router.get("/questions/{qid}")
def question_detail(qid: str, supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    """Question + all exam/year occurrences + duplicate groups — full provenance."""
    require_admin(supabase, user_id)
    q = supabase.table("question_bank").select("*").eq("id", qid).single().execute().data
    if not q:
        raise HTTPException(404, "Question not found")
    occ = supabase.table("question_occurrences").select("*").eq("question_bank_id", qid).execute().data or []
    groups = supabase.table("question_groups").select("*").eq("question_bank_id", qid).execute().data or []
    # resolve exam names for occurrences
    exam_ids = {o.get("exam_id") for o in occ if o.get("exam_id")}
    exam_ids.add(q.get("exam_id"))
    exam_ids.discard(None)
    exams = {}
    if exam_ids:
        er = supabase.table("exams").select("id,name,name_hi").in_("id", list(exam_ids)).execute()
        exams = {e["id"]: e for e in er.data or []}
    return {"question": q, "occurrences": occ, "groups": groups, "exams": exams}


@router.get("/feedback")
def list_feedback(status: str = "open", limit: int = 100,
                  supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    require_admin(supabase, user_id)
    res = supabase.table("student_feedback").select("*").eq("status", status) \
        .order("created_at", desc=True).limit(limit).execute()
    return {"feedback": res.data or []}


class FeedbackIn(BaseModel):
    status: str  # reviewed | applied | rejected


@router.post("/feedback/{fid}")
def update_feedback(fid: str, payload: FeedbackIn,
                    supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    require_admin(supabase, user_id)
    if payload.status not in ("reviewed", "applied", "rejected"):
        raise HTTPException(400, "invalid status")
    supabase.table("student_feedback").update({"status": payload.status}).eq("id", fid).execute()
    return {"status": payload.status}
