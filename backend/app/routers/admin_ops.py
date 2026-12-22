"""Admin operations — batches, live monitoring, student management, exports.

All endpoints are admin-only (role='admin'; content_manager is rejected for
sensitive operations). Server-side authorization only — frontend checks are
cosmetic.
"""
import csv
import io
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from supabase import Client

from app.deps import get_supabase, get_user_id

router = APIRouter(tags=["admin-ops"])


def _admin(supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    """Admin-only dependency — content_manager and students are rejected.

    These endpoints expose student PII (exports, monitoring, batches), so
    they require role='admin' specifically — NOT the broader admin/
    content_manager check used by content-management endpoints.
    """
    res = supabase.table("user_roles").select("role").eq("user_id", user_id).execute()
    if not any(r["role"] == "admin" for r in res.data or []):
        raise HTTPException(403, "Admin access required")
    return user_id


def _audit(supabase: Client, admin_id: str, action: str, entity: str, entity_id: str, details: dict | None = None):
    try:
        supabase.table("admin_activity").insert({
            "admin_id": admin_id, "action": action, "entity": entity,
            "entity_id": entity_id, "details": details or {},
        }).execute()
    except Exception:
        pass  # audit must never break the operation


def _now():
    return datetime.now(timezone.utc)


# ---------------- Batches ----------------

class BatchIn(BaseModel):
    name: str
    description: str | None = None
    exam_id: str | None = None
    status: str = "active"


@router.get("/api/admin/batches")
def list_batches(supabase: Client = Depends(get_supabase), user_id: str = Depends(_admin)):
    res = supabase.table("batches").select("*, mock_tests(title)").order("created_at", desc=True).execute()
    batches = []
    for b in res.data or []:
        t = b.pop("mock_tests", None)
        b["exam_title"] = (t or {}).get("title")
        cnt = supabase.table("profiles").select("id", count="exact").eq("batch_id", b["id"]).execute()
        b["student_count"] = cnt.count or 0
        batches.append(b)
    return {"batches": batches}


@router.post("/api/admin/batches", status_code=201)
def create_batch(payload: BatchIn, supabase: Client = Depends(get_supabase),
                 user_id: str = Depends(_admin)):
    if not payload.name.strip():
        raise HTTPException(400, "Batch name required")
    if payload.status not in ("active", "archived"):
        raise HTTPException(400, "Invalid status")
    ins = supabase.table("batches").insert({
        "name": payload.name.strip(), "description": payload.description,
        "exam_id": payload.exam_id, "status": payload.status, "created_by": user_id,
    }).execute()
    if not ins.data:
        raise HTTPException(500, "Could not create batch")
    _audit(supabase, user_id, "batch.create", "batch", ins.data[0]["id"], {"name": payload.name})
    return ins.data[0]


@router.patch("/api/admin/batches/{batch_id}")
def update_batch(batch_id: str, payload: BatchIn, supabase: Client = Depends(get_supabase),
                 user_id: str = Depends(_admin)):
    upd = {k: v for k, v in payload.model_dump().items() if v is not None}
    upd["updated_at"] = _now().isoformat()
    res = supabase.table("batches").update(upd).eq("id", batch_id).execute()
    if not res.data:
        raise HTTPException(404, "Batch not found")
    _audit(supabase, user_id, "batch.update", "batch", batch_id, upd)
    return res.data[0]


@router.delete("/api/admin/batches/{batch_id}")
def delete_batch(batch_id: str, supabase: Client = Depends(get_supabase),
                 user_id: str = Depends(_admin)):
    # Safe dependency check — never silently orphan students.
    cnt = supabase.table("profiles").select("id", count="exact").eq("batch_id", batch_id).execute()
    if (cnt.count or 0) > 0:
        raise HTTPException(409, f"Batch has {cnt.count} students — reassign them first")
    res = supabase.table("batches").delete().eq("id", batch_id).execute()
    if not res.data:
        raise HTTPException(404, "Batch not found")
    _audit(supabase, user_id, "batch.delete", "batch", batch_id)
    return {"deleted": True}


class AssignIn(BaseModel):
    student_ids: list[str]
    batch_id: str | None = None  # null = unassign


@router.post("/api/admin/batches/assign")
def assign_students(payload: AssignIn, supabase: Client = Depends(get_supabase),
                    user_id: str = Depends(_admin)):
    if not payload.student_ids:
        raise HTTPException(400, "No students selected")
    if payload.batch_id:
        b = supabase.table("batches").select("id,status").eq("id", payload.batch_id).execute()
        if not b.data:
            raise HTTPException(404, "Batch not found")
        if b.data[0].get("status") == "archived":
            raise HTTPException(400, "Cannot assign to an archived batch")
    res = supabase.table("profiles").update({"batch_id": payload.batch_id}) \
        .in_("id", payload.student_ids).execute()
    _audit(supabase, user_id, "batch.assign", "batch", payload.batch_id or "none",
           {"count": len(res.data or []), "students": payload.student_ids[:50]})
    return {"updated": len(res.data or [])}


# ---------------- Live exam monitoring ----------------

@router.get("/api/admin/exams/{test_id}/monitor")
def monitor_exam(test_id: str, supabase: Client = Depends(get_supabase),
                 user_id: str = Depends(_admin)):
    """Live view: candidates, attempt status, last activity, session conflicts.
    Read-only — admins can NEVER edit student answers through this API."""
    test = supabase.table("mock_tests").select("id,title,exam_mode,live_at,scheduled_at,duration_minutes").eq("id", test_id).execute()
    if not test.data:
        raise HTTPException(404, "Exam not found")
    t = test.data[0]

    attempts = supabase.table("test_attempts").select(
        "id,user_id,started_at,submitted_at,score,admit_card_no,session_token,session_seen_at"
    ).eq("test_id", test_id).order("started_at", desc=True).limit(500).execute().data or []

    # Batch-resolve student names/roll numbers
    uids = list({a["user_id"] for a in attempts})
    profs = supabase.table("profiles").select("id,full_name,email,batch_id").in_("id", uids).execute().data or [] if uids else []
    pmap = {p["id"]: p for p in profs}
    batch_ids = list({p.get("batch_id") for p in profs if p.get("batch_id")})
    batches = {b["id"]: b["name"] for b in (supabase.table("batches").select("id,name").in_("id", batch_ids).execute().data or [])} if batch_ids else {}

    now = _now()
    rows = []
    for a in attempts:
        started = datetime.fromisoformat(a["started_at"].replace("Z", "+00:00")) if a.get("started_at") else None
        deadline = started.timestamp() + (t.get("duration_minutes") or 60) * 60 if started else None
        remaining = max(0, int(deadline - now.timestamp())) if deadline else None
        last_seen = a.get("session_seen_at")
        # "Disconnected" heuristic: session older than 10 min without heartbeat
        disconnected = False
        if last_seen and not a.get("submitted_at"):
            try:
                ls = datetime.fromisoformat(str(last_seen).replace("Z", "+00:00"))
                disconnected = (now - ls).total_seconds() > 600
            except Exception:
                pass
        p = pmap.get(a["user_id"], {})
        rows.append({
            "attempt_id": a["id"],
            "student": p.get("full_name") or p.get("email") or a["user_id"][:8],
            "email": p.get("email"),
            "admit_card_no": a.get("admit_card_no"),
            "batch": batches.get(p.get("batch_id"), "—"),
            "status": "submitted" if a.get("submitted_at") else ("expired" if remaining == 0 else "in_progress"),
            "score": a.get("score"),
            "started_at": a.get("started_at"),
            "submitted_at": a.get("submitted_at"),
            "remaining_seconds": remaining,
            "session_active": bool(a.get("session_token")),
            "disconnected": disconnected,
        })
    return {"exam": t, "attempts": rows, "total_candidates": len(rows)}


# ---------------- Student management ----------------

@router.get("/api/admin/students")
def list_students(search: str = "", batch_id: str = "", membership: str = "",
                  page: int = Query(1, ge=1), size: int = Query(20, ge=1, le=100),
                  supabase: Client = Depends(get_supabase), user_id: str = Depends(_admin)):
    q = supabase.table("profiles").select(
        "id,full_name,email,membership,batch_id,created_at", count="exact"
    )
    if membership in ("free", "premium"):
        q = q.eq("membership", membership)
    if batch_id:
        q = q.eq("batch_id", batch_id)
    if search:
        q = q.or_(f"full_name.ilike.%{search}%,email.ilike.%{search}%")
    res = q.order("created_at", desc=True).range((page - 1) * size, page * size - 1).execute()
    profs = res.data or []
    batch_ids = list({p.get("batch_id") for p in profs if p.get("batch_id")})
    batches = {b["id"]: b["name"] for b in (supabase.table("batches").select("id,name").in_("id", batch_ids).execute().data or [])} if batch_ids else {}
    for p in profs:
        p["batch_name"] = batches.get(p.get("batch_id"), None)
    return {"students": profs, "total": res.count or 0, "page": page, "size": size}


@router.get("/api/admin/students/{student_id}/overview")
def student_overview(student_id: str, supabase: Client = Depends(get_supabase),
                     user_id: str = Depends(_admin)):
    prof = supabase.table("profiles").select("id,full_name,email,membership,batch_id,created_at").eq("id", student_id).execute()
    if not prof.data:
        raise HTTPException(404, "Student not found")
    attempts = supabase.table("test_attempts").select(
        "id,test_id,score,total_marks,accuracy,submitted_at,started_at,time_taken_seconds"
    ).eq("user_id", student_id).order("started_at", desc=True).limit(50).execute().data or []
    tests = {t["id"]: t["title"] for t in (supabase.table("mock_tests").select("id,title").execute().data or [])}
    for a in attempts:
        a["test_title"] = tests.get(a["test_id"], "—")
    done = [a for a in attempts if a.get("submitted_at")]
    avg = round(sum(a.get("score") or 0 for a in done) / len(done), 1) if done else None
    return {"student": prof.data[0], "attempts": attempts,
            "stats": {"attempts": len(attempts), "completed": len(done), "avg_score": avg}}


# ---------------- Reports & exports ----------------

def _csv_response(filename: str, header: list[str], rows: list[list]) -> StreamingResponse:
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(header)
    w.writerows(rows)
    buf.seek(0)
    return StreamingResponse(iter([buf.getvalue()]), media_type="text/csv",
                             headers={"Content-Disposition": f"attachment; filename={filename}"})


@router.get("/api/admin/export/students")
def export_students(batch_id: str = "", supabase: Client = Depends(get_supabase),
                    user_id: str = Depends(_admin)):
    q = supabase.table("profiles").select("full_name,email,membership,batch_id,created_at")
    if batch_id:
        q = q.eq("batch_id", batch_id)
    res = q.order("created_at", desc=True).limit(5000).execute()
    batch_ids = list({p.get("batch_id") for p in (res.data or []) if p.get("batch_id")})
    batches = {b["id"]: b["name"] for b in (supabase.table("batches").select("id,name").in_("id", batch_ids).execute().data or [])} if batch_ids else {}
    rows = [[p.get("full_name"), p.get("email"), p.get("membership"),
             batches.get(p.get("batch_id"), ""), p.get("created_at", "")[:10]] for p in res.data or []]
    _audit(supabase, user_id, "export.students", "export", "students", {"rows": len(rows)})
    return _csv_response("students.csv", ["Name", "Email", "Membership", "Batch", "Joined"], rows)


@router.get("/api/admin/export/exam-results")
def export_exam_results(test_id: str, supabase: Client = Depends(get_supabase),
                        user_id: str = Depends(_admin)):
    attempts = supabase.table("test_attempts").select(
        "user_id,score,total_marks,accuracy,time_taken_seconds,submitted_at,admit_card_no"
    ).eq("test_id", test_id).not_.is_("submitted_at", "null").execute()
    uids = list({a["user_id"] for a in attempts.data or []})
    profs = supabase.table("profiles").select("id,full_name,email").in_("id", uids).execute().data or [] if uids else []
    pmap = {p["id"]: p for p in profs}
    rows = [[pmap.get(a["user_id"], {}).get("full_name", ""),
             pmap.get(a["user_id"], {}).get("email", ""),
             a.get("admit_card_no") or "", a.get("score"), a.get("total_marks"),
             a.get("accuracy"), a.get("time_taken_seconds"),
             (a.get("submitted_at") or "")[:19]] for a in attempts.data or []]
    _audit(supabase, user_id, "export.exam_results", "export", test_id, {"rows": len(rows)})
    return _csv_response(f"exam-results-{test_id[:8]}.csv",
                         ["Student", "Email", "Admit Card", "Score", "Total", "Accuracy %", "Time (s)", "Submitted"], rows)
