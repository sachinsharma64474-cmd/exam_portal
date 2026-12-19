"""Persistent background job worker.

Claims due rows from paper_submissions and research_jobs, executes them,
handles retries with exponential backoff, prevents duplicate execution via
status+locked_at claiming, and recovers stale 'processing' jobs after a
server restart. Runs as an asyncio task started in the FastAPI lifespan.
"""
import asyncio
import logging
from datetime import datetime, timezone, timedelta

from app.services import paper_verify, research as research_service

log = logging.getLogger("exampath.jobs")

POLL_SECONDS = 15
STALE_LOCK_MINUTES = 10
MAX_ATTEMPTS_DEFAULT = 3


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _iso(dt: datetime) -> str:
    return dt.isoformat()


def claim_pending(supabase, table: str, row_id: str) -> bool:
    """Claim a pending job: pending -> processing with lock timestamp."""
    row = supabase.table(table).select("attempts,status").eq("id", row_id).single().execute().data
    if not row or row.get("status") != "pending":
        return False
    res = supabase.table(table).update({
        "status": "processing",
        "locked_at": _iso(_now()),
        "attempts": (row.get("attempts") or 0) + 1,
        "started_at": _iso(_now()),
    }).eq("id", row_id).eq("status", "pending").execute()
    return bool(res.data)


def release_for_retry(supabase, table: str, row_id: str, attempts: int, max_attempts: int):
    """Return job to pending with exponential backoff, or fail permanently."""
    if attempts >= max_attempts:
        supabase.table(table).update({
            "status": "failed" if table == "research_jobs" else "needs_review",
            "finished_at": _iso(_now()),
            "error": f"max attempts ({max_attempts}) exceeded",
            "locked_at": None,
        }).eq("id", row_id).execute()
        _log_failure(supabase, table, row_id, "max_attempts")
        return
    backoff = timedelta(minutes=2 ** attempts)
    supabase.table(table).update({
        "status": "pending",
        "next_run_at": _iso(_now() + backoff),
        "locked_at": None,
    }).eq("id", row_id).execute()


def _log_failure(supabase, table: str, row_id: str, reason: str):
    try:
        supabase.table("audit_logs").insert({
            "actor_id": None,
            "action": f"{table}_job_failed",
            "entity_type": table,
            "entity_id": row_id,
            "payload": {"reason": reason},
        }).execute()
    except Exception:
        pass


def recover_stale(supabase):
    """Restart recovery: processing jobs with an old lock go back to pending."""
    cutoff = _iso(_now() - timedelta(minutes=STALE_LOCK_MINUTES))
    for table in ("paper_submissions", "research_jobs"):
        try:
            supabase.table(table).update({
                "status": "pending",
                "locked_at": None,
                "next_run_at": _iso(_now()),
            }).eq("status", "processing").lt("locked_at", cutoff).execute()
        except Exception as e:
            log.warning("recover_stale %s: %s", table, e)


def _due_jobs(supabase, table: str, limit: int = 5):
    now = _iso(_now())
    q = supabase.table(table).select("id,attempts,max_attempts") \
        .eq("status", "pending").order("created_at").limit(limit)
    try:
        res = q.lte("next_run_at", now).execute()
        if res.data:
            return res.data
    except Exception:
        pass
    # next_run_at may be null for manual jobs — fetch pending without filter too
    res = supabase.table(table).select("id,attempts,max_attempts") \
        .eq("status", "pending").is_("next_run_at", "null").order("created_at").limit(limit).execute()
    return res.data or []


def _run_paper_job(supabase, row_id: str):
    paper_verify.run_verification(supabase, row_id)


def _run_research_job(supabase, row_id: str):
    job = supabase.table("research_jobs").select("schedule").eq("id", row_id).single().execute().data or {}
    research_service.run_research_job(supabase, row_id)
    # reschedule recurring jobs instead of leaving them 'completed'
    sched = job.get("schedule")
    if sched in ("daily", "weekly"):
        interval = timedelta(days=1 if sched == "daily" else 7)
        supabase.table("research_jobs").update({
            "status": "pending",
            "next_run_at": _iso(_now() + interval),
            "locked_at": None,
            "finished_at": None,
        }).eq("id", row_id).execute()


def tick(supabase):
    """One worker pass: claim and run due jobs. Safe to call repeatedly."""
    for row in _due_jobs(supabase, "paper_submissions"):
        if not claim_pending(supabase, "paper_submissions", row["id"]):
            continue
        try:
            _run_paper_job(supabase, row["id"])
        except Exception as e:
            log.exception("paper job %s failed", row["id"])
            supabase.table("paper_submissions").update({"error": str(e)[:300]}).eq("id", row["id"]).execute()
            release_for_retry(supabase, "paper_submissions", row["id"],
                              row.get("attempts") or 1, row.get("max_attempts") or MAX_ATTEMPTS_DEFAULT)

    for row in _due_jobs(supabase, "research_jobs"):
        if not claim_pending(supabase, "research_jobs", row["id"]):
            continue
        try:
            _run_research_job(supabase, row["id"])
        except Exception as e:
            log.exception("research job %s failed", row["id"])
            release_for_retry(supabase, "research_jobs", row["id"],
                              row.get("attempts") or 1, row.get("max_attempts") or MAX_ATTEMPTS_DEFAULT)


async def worker_loop(get_supabase):
    """Asyncio loop: recover stale jobs once, then poll forever."""
    supabase = get_supabase()
    recover_stale(supabase)
    log.info("job worker started (poll=%ss)", POLL_SECONDS)
    while True:
        try:
            # fresh client per tick is cheap and avoids stale connections
            tick(get_supabase())
        except Exception as e:
            log.warning("worker tick failed: %s", e)
        await asyncio.sleep(POLL_SECONDS)
