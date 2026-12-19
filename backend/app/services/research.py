"""Automatic internet research agent.

Discovers exam-related information from ADMIN-CONFIGURED authorized sources
only (research_sources table). Rules enforced here:

- Only fetches base_urls an admin has explicitly whitelisted.
- Respects allowed_use: 'metadata_only' stores title/url/date only;
  'facts' may store short factual excerpts; 'full_text_authorized' may store text.
- Never bypasses paywalls/auth/CAPTCHA — fetch failures are logged, not retried aggressively.
- Findings are stored as 'unverified' or 'needs_review'; nothing enters the
  verified PYQ database without the verification pipeline.
- All runs are logged in research_jobs + research_findings for audit.
"""
import re
from datetime import datetime, timezone
import httpx

EXAM_RE = re.compile(r"(MP\s*Patwari|Patwari|MPPSC|MP\s*Police|SSC\s*CGL|SSC\s*CHSL|Railway|RRB|MPESB|MP\s*TET|UPSC)", re.I)
YEAR_RE = re.compile(r"\b(20\d{2})\b")
PYQ_RE = re.compile(r"(previous\s*year|pyq|question\s*paper|exam\s*paper|old\s*paper)", re.I)
NOTIF_RE = re.compile(r"(notification|apply|recruitment|bharti|भर्ती|advertisement)", re.I)
SYL_RE = re.compile(r"(syllabus|पाठ्यक्रम|पैटर्न|pattern)", re.I)


def _classify(title: str, url: str) -> str:
    t = f"{title} {url}"
    if PYQ_RE.search(t):
        return "pyq"
    if NOTIF_RE.search(t):
        return "notification"
    if SYL_RE.search(t):
        return "syllabus"
    return "note"


def _extract_year(text: str) -> int | None:
    years = [int(y) for y in YEAR_RE.findall(text or "")]
    return max(years) if years else None


def _detect_exam(text: str) -> str | None:
    m = EXAM_RE.search(text or "")
    return m.group(0).strip() if m else None


def run_research_job(supabase, job_id: str) -> dict:
    """Execute a research_jobs row: crawl whitelisted sources, store findings."""
    job = supabase.table("research_jobs").select("*").eq("id", job_id).single().execute().data
    if not job:
        return {"error": "job not found"}

    supabase.table("research_jobs").update({
        "status": "processing", "started_at": datetime.now(timezone.utc).isoformat(),
    }).eq("id", job_id).execute()

    params = job.get("params") or {}
    query = params.get("query", "")
    exam_id = job.get("exam_id") or params.get("exam_id")

    sources = supabase.table("research_sources").select("*").eq("is_active", True).execute().data or []
    findings_count = verified_count = 0
    errors = []

    # duplicate prevention: preload existing finding URLs once per job
    existing_urls = set()
    try:
        prev = supabase.table("research_findings").select("url").limit(10000).execute().data or []
        existing_urls = {r["url"] for r in prev if r.get("url")}
    except Exception:
        pass

    for src in sources:
        base = (src.get("base_url") or "").rstrip("/")
        if not base.startswith(("http://", "https://")):
            errors.append(f"{src.get('name')}: invalid base_url")
            continue
        try:
            # Fetch the source index page only — we do NOT crawl deep or bypass anything.
            resp = httpx.get(base, timeout=15, follow_redirects=True,
                             headers={"User-Agent": "ExamPathMP-ResearchBot/1.0 (+educational)"})
            if resp.status_code != 200:
                errors.append(f"{src.get('name')}: HTTP {resp.status_code}")
                supabase.table("research_sources").update(
                    {"last_crawled_at": datetime.now(timezone.utc).isoformat()}).eq("id", src["id"]).execute()
                continue
            html = resp.text[:200000]
            # Extract links + titles (very light parsing, no JS)
            links = re.findall(r'<a[^>]+href=["\']([^"\']+)["\'][^>]*>(.*?)</a>', html, re.S | re.I)[:200]
            allowed = src.get("allowed_use", "metadata_only")

            for href, label in links:
                label_text = re.sub(r"<[^>]+>", "", label).strip()[:200]
                if not label_text:
                    continue
                full_url = href if href.startswith("http") else f"{base}/{href.lstrip('/')}"
                blob = f"{label_text} {full_url} {query}"
                if query and query.lower() not in blob.lower():
                    continue
                ftype = _classify(label_text, full_url)
                if full_url in existing_urls:
                    continue  # duplicate finding — skip
                status = "needs_review" if (ftype == "pyq" or exam_id) else "unverified"
                content = None
                if allowed == "facts":
                    content = {"excerpt": label_text[:300]}
                elif allowed == "full_text_authorized":
                    content = {"excerpt": label_text[:1000]}

                supabase.table("research_findings").insert({
                    "job_id": job_id,
                    "source_id": src["id"],
                    "exam_id": exam_id,
                    "finding_type": ftype,
                    "title": label_text,
                    "url": full_url,
                    "published_at": None,
                    "exam_name_detected": _detect_exam(blob),
                    "year_detected": _extract_year(blob),
                    "verification_status": status,
                    "content": content,
                }).execute()
                findings_count += 1
                if status == "needs_review":
                    verified_count += 1

            supabase.table("research_sources").update(
                {"last_crawled_at": datetime.now(timezone.utc).isoformat()}).eq("id", src["id"]).execute()
        except Exception as e:
            errors.append(f"{src.get('name')}: {str(e)[:150]}")

    status = "completed" if not errors else ("completed" if findings_count else "failed")
    supabase.table("research_jobs").update({
        "status": status,
        "finished_at": datetime.now(timezone.utc).isoformat(),
        "items_found": findings_count,
        "items_verified": verified_count,
        "result": {"errors": errors[:20], "sources_crawled": len(sources)},
        "error": "; ".join(errors[:5]) if status == "failed" else None,
    }).eq("id", job_id).execute()

    return {"status": status, "findings": findings_count, "errors": errors[:10]}


def schedule_job(supabase, job_type: str, exam_id: str | None = None,
                 params: dict | None = None, schedule: str = "manual",
                 created_by: str | None = None) -> dict:
    """Create a research_jobs row (admin only — caller enforces)."""
    res = supabase.table("research_jobs").insert({
        "job_type": job_type,
        "exam_id": exam_id,
        "params": params or {},
        "schedule": schedule,
        # recurring jobs run immediately, then reschedule; manual runs once
        "next_run_at": datetime.now(timezone.utc).isoformat(),
    }).execute()
    return res.data[0] if res.data else {}
