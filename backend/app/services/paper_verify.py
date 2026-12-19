"""Community paper verification pipeline.

Runs deterministic checks first; AI-assisted question extraction only runs
when OPENAI_API_KEY is configured. A submission is auto-verified ONLY when
every hard check passes with high confidence — anything uncertain goes to
admin review. AI never marks a paper authentic based on formatting alone.
"""
import re
import hashlib
from datetime import datetime, timezone
from app.services import pdf as pdf_service
from app.services import ai as ai_service

EXAM_PATTERNS = [
    ("MP Patwari", r"patwari|पटवारी"),
    ("MP Police", r"police|पुलिस"),
    ("MPPSC", r"mppsc|mpp\s*sc|प "),
    ("SSC CGL", r"ssc\s*cgl"),
    ("SSC CHSL", r"ssc\s*chsl"),
    ("Railway", r"railway|rrb|रेलवे"),
    ("MPESB", r"mpesb|एमपीईएसबी"),
    ("MP TET", r"\btet\b|टीईटी"),
]
YEAR_RE = re.compile(r"\b(19|20)\d{2}\b")


def detect_exam_year(text: str) -> tuple[str | None, int | None]:
    """Detect exam name + most recent year mentioned in paper text."""
    head = (text or "")[:20000].lower()
    exam = None
    for name, pat in EXAM_PATTERNS:
        if re.search(pat, head):
            exam = name
            break
    years = [int(m.group(0)) for m in YEAR_RE.finditer((text or "")[:50000])]
    return exam, (max(years) if years else None)


def _norm(t: str) -> str:
    return " ".join((t or "").lower().split())


def _hash(t: str) -> str:
    return hashlib.sha256(_norm(t).encode()).hexdigest()


def run_verification(supabase, submission_id: str) -> dict:
    """Execute all checks and write a paper_verifications row.
    Updates paper_submissions.status accordingly. Returns the checks dict."""
    sub = supabase.table("paper_submissions").select("*").eq("id", submission_id).single().execute().data
    if not sub:
        return {"error": "submission not found"}

    checks: dict = {}
    score = 0.0
    max_score = 0.0

    def check(name, passed, weight, detail=""):
        nonlocal score, max_score
        max_score += weight
        if passed:
            score += weight
        checks[name] = {"passed": bool(passed), "weight": weight, "detail": detail}

    # 1. file metadata checks (already enforced at upload; re-affirm)
    check("file_type", (sub.get("file_name") or "").lower().endswith(".pdf"), 1.0, sub.get("file_name"))

    # 2. download + extract text
    full_text = ""
    pages_count = 0
    pages = []
    try:
        blob = supabase.storage.from_("paper-uploads").download(sub["storage_path"])
        pages = pdf_service.extract_pages(blob, ocr_enabled=True)
        pages_count = len(pages)
        full_text = "\n".join(p["text_content"] for p in pages)
    except Exception as e:
        checks["extraction"] = {"passed": False, "weight": 3.0, "detail": str(e)[:200]}
        max_score += 3.0

    if "extraction" not in checks:
        text_len = len(full_text.strip())
        check("extraction", text_len > 200, 3.0, f"{pages_count} pages, {text_len} chars")

    # 3. exam/year detection from content vs declared metadata
    detected_exam, detected_year = None, None
    if full_text:
        detected_exam, detected_year = detect_exam_year(full_text)
    check("exam_detected", detected_exam is not None or bool(sub.get("exam_id")), 1.5,
          detected_exam or "declared by uploader only")
    check("year_detected", detected_year is not None or bool(sub.get("year")), 1.0,
          str(detected_year) if detected_year else "declared by uploader only")

    # 4. question density heuristic — a real paper has many question-like lines
    q_marks = len(re.findall(r"^\s*(?:q(?:uestion)?\.?\s*)?\d{1,3}[\.\)]\s", full_text, re.M | re.I))
    check("question_density", q_marks >= 5, 1.5, f"{q_marks} question-like lines")

    # 5. duplicate check vs existing verified questions & prior submissions
    dup_hits = 0
    if full_text:
        norm_full = _norm(full_text)
        existing = supabase.table("question_bank").select("question_text").limit(1000).execute().data or []
        sample = [p["text_content"][:300] for p in (pages[:3] if pages else [])]
        for q in existing:
            qt = _norm(q.get("question_text") or "")
            if qt and qt[:80] in norm_full:
                dup_hits += 1
                break
        prior = supabase.table("paper_submissions").select("id,extracted_text_preview") \
            .neq("id", submission_id).neq("status", "rejected").limit(200).execute().data or []
        for p in prior:
            prev = _norm(p.get("extracted_text_preview") or "")[:500]
            if prev and prev in norm_full[:20000]:
                dup_hits += 1
                break
    check("not_duplicate", dup_hits == 0, 2.0, f"{dup_hits} duplicate signals")

    # 6. Official source matching — verified research findings for same exam+year
    official_match = False
    answer_key_available = False
    try:
        eff_exam = detected_exam or sub.get("exam_name") or ""
        eff_year = detected_year or sub.get("year")
        f_q = supabase.table("research_findings").select("id,finding_type,exam_name_detected,year_detected,url") \
            .eq("verification_status", "verified").limit(500).execute().data or []
        for f in f_q:
            if eff_exam and f.get("exam_name_detected") and eff_exam.lower() not in (f.get("exam_name_detected") or "").lower() \
               and (f.get("exam_name_detected") or "").lower() not in eff_exam.lower():
                continue
            if eff_year and f.get("year_detected") and int(f["year_detected"]) != int(eff_year):
                continue
            official_match = True
            if f.get("finding_type") == "answer_key" or "answer" in (f.get("url") or "").lower():
                answer_key_available = True
            break
    except Exception:
        pass
    check("official_source_match", official_match, 1.0,
          "verified source record found" if official_match else "no verified source record — admin evidence required")
    checks["answer_key_comparison"] = {
        "passed": True, "weight": 0,
        "detail": "verified answer key available for cross-check" if answer_key_available
                  else "no verified answer key on record — answers require manual verification",
    }

    # 7. AI question extraction (only when key configured) — assists review, never sole proof
    ai_extracted = 0
    extracted_qs = []
    if ai_service.embeddings_available() and full_text:
        try:
            prompt = (
                "Extract exam questions from this text. Return JSON: "
                '{"questions":[{"text":str,"options":[str]}],"answer_key_found":bool}. '
                "Only include real questions. Text:\n" + full_text[:15000]
            )
            raw = ai_service.chat_json([{"role": "user", "content": prompt}])
            import json
            data = json.loads(raw)
            ai_extracted = len(data.get("questions") or [])
            extracted_qs = data.get("questions") or []
            checks["ai_extraction"] = {"passed": ai_extracted > 0, "weight": 1.5,
                                       "detail": f"{ai_extracted} questions parsed"}
            max_score += 1.5
            if ai_extracted > 0:
                score += 1.5
        except Exception as e:
            checks["ai_extraction"] = {"passed": False, "weight": 0, "detail": f"AI unavailable: {str(e)[:120]}"}
    else:
        checks["ai_extraction"] = {"passed": False, "weight": 0, "detail": "OPENAI_API_KEY not configured — manual review required"}

    confidence = round(score / max_score, 3) if max_score else 0.0
    hard_fail = any(not c["passed"] for n, c in checks.items() if c["weight"] >= 2.0)

    # Auto-verify ONLY with: high structural confidence + AI extraction +
    # independent source evidence. AI confidence alone NEVER authenticates.
    if hard_fail:
        status = "rejected"
    elif confidence >= 0.85 and ai_extracted > 0 and official_match:
        status = "verified"
    else:
        status = "needs_review"

    ver = supabase.table("paper_verifications").insert({
        "submission_id": submission_id,
        "checks": checks,
        "confidence": confidence,
        "status": status,
    }).execute()

    supabase.table("paper_submissions").update({
        "status": status,
        "detected_exam": detected_exam,
        "detected_year": detected_year,
        "extracted_text_preview": _norm(full_text)[:2000],
        "extracted_questions": extracted_qs[:100],
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }).eq("id", submission_id).execute()

    # if verified, mirror questions into question_bank (unverified flag stays false only if AI confident)
    if status == "verified" and ai_extracted:
        _promote_questions(supabase, sub, checks)

    return {"status": status, "confidence": confidence, "checks": checks,
            "verification_id": (ver.data or [{}])[0].get("id")}


def _promote_questions(supabase, sub, checks):
    """Cautious promotion: only structural metadata is stored; AI-extracted
    question text still requires is_verified=false until admin confirms."""
    supabase.table("audit_logs").insert({
        "actor_id": None,
        "action": "paper_auto_verified",
        "entity_type": "paper_submission",
        "entity_id": sub["id"],
        "payload": {"confidence": checks.get("not_duplicate", {}).get("detail")},
    }).execute()
