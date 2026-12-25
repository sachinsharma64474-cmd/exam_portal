"""Unified Smart Notes generation: multi-output background job with real stage tracking."""
import logging
import re
from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException, BackgroundTasks
from pydantic import BaseModel, Field
from supabase import Client
from app.deps import get_supabase, get_user_id, check_ai_quota, get_membership, rate_limit_user
from app.config import get_settings
from app.services import ai as ai_service
from app.services import notes as notes_service

router = APIRouter(prefix="/api/ai", tags=["smart-notes"])
settings = get_settings()
logger = logging.getLogger("exampath.notes_gen")

VALID_OUTPUTS = {"short", "detailed", "topics", "revision", "onepager", "flashcards", "mcq", "pyq"}

STAGES = {
    "short": "Generating short notes",
    "detailed": "Generating detailed notes",
    "topics": "Analyzing important topics",
    "revision": "Generating complete revision notes",
    "onepager": "Preparing one-page revision sheet",
    "flashcards": "Creating flashcards",
    "mcq": "Generating practice MCQs",
    "pyq": "Matching verified previous-year questions",
}

NOTE_TYPE = {
    "short": "short", "detailed": "detailed", "topics": "topics",
    "revision": "revision", "onepager": "revision", "flashcards": "flashcards",
    "mcq": "mcq",
}
NOTE_KEY_TYPES = {"short", "detailed", "topics", "mcq", "flashcards"}


def _note_key(note: dict) -> str:
    note_type = note.get("note_type")
    title = str(note.get("title") or "")
    if note_type == "revision":
        return "onepager" if re.search(r"one.?page", title, re.I) else "revision"
    return note_type if note_type in NOTE_KEY_TYPES else "notes"


def _now():
    return datetime.now(timezone.utc).isoformat()


def _set_stage(supabase, gen_id, stage):
    supabase.table("notes_generations").update({"stage": stage, "updated_at": _now()}).eq("id", gen_id).execute()


def _get_doc_text(supabase: Client, doc_id: str, user_id: str, chapter_id: str | None = None) -> str:
    doc = supabase.table("uploaded_documents").select("owner_id,status").eq("id", doc_id).single().execute()
    if not doc.data or doc.data["owner_id"] != user_id:
        raise HTTPException(403, "Document not accessible")
    if doc.data["status"] != "completed":
        raise HTTPException(400, f"Document is not ready (status: {doc.data['status']})")

    query = supabase.table("document_pages").select("page_number,text_content").eq("document_id", doc_id)
    if chapter_id:
        chapter = supabase.table("book_chapters").select("id,start_page,end_page") \
            .eq("id", chapter_id).eq("document_id", doc_id).eq("owner_id", user_id).single().execute()
        if not chapter.data:
            raise HTTPException(404, "Chapter not found")
        start = chapter.data.get("start_page")
        end = chapter.data.get("end_page")
        if start is not None:
            query = query.gte("page_number", start)
        if end is not None:
            query = query.lte("page_number", end)
    res = query.order("page_number").execute()
    if not res.data:
        raise HTTPException(400, "No extracted text found for this selection")
    return "\n\n".join(f"--- Page {p['page_number']} ---\n{p['text_content']}" for p in res.data)


def _store_note(supabase, gen_id, owner_id, doc_id, exam_id, note_type, language, title, content, chapter_id=None, provider=None, model=None):
    return supabase.table("generated_notes").insert({
        "generation_id": gen_id, "document_id": doc_id, "owner_id": owner_id,
        "book_chapter_id": chapter_id,
        "exam_id": exam_id, "note_type": note_type, "language": language,
        "title": title, "content": content,
        "provider": provider, "model": model,
    }).execute()


class GenerateIn(BaseModel):
    document_id: str
    chapter_id: str | None = None
    exam_id: str | None = None
    exam_name: str | None = Field(default=None, max_length=300)
    exam_slug: str | None = Field(default=None, max_length=200)
    language: str = "hinglish"
    outputs: list[str] = Field(max_length=20)
    mcq_count: int = Field(default=10, ge=1, le=50)


def _safe_int(v, default=0) -> int:
    try:
        return int(v)
    except (TypeError, ValueError):
        return default


def _process_generation(gen_id: str, payload: GenerateIn, user_id: str):
    """Background task — updates notes_generations.stage as it works."""
    supabase = get_supabase()
    providers_used: list[str] = []
    models_used: list[str] = []

    def _meta() -> dict:
        return {}

    def _track(meta: dict):
        if meta.get("provider") and meta["provider"] not in providers_used:
            providers_used.append(meta["provider"])
        if meta.get("model") and meta["model"] not in models_used:
            models_used.append(meta["model"])

    def _finish_status(status: str, error: str | None = None):
        update = {"status": status, "updated_at": _now(),
                  "ai_provider": "+".join(providers_used) or None,
                  "ai_model": "+".join(models_used) or None}
        if status == "completed":
            update["stage"] = "Completed"
        if error:
            update["error"] = error[:500]
        supabase.table("notes_generations").update(update).eq("id", gen_id).execute()

    try:
        _set_stage(supabase, gen_id, "Preparing document")
        doc_text = _get_doc_text(supabase, payload.document_id, user_id, payload.chapter_id)
        cache: dict = {}

        for out in payload.outputs:
            if out not in VALID_OUTPUTS or out == "pyq":
                continue  # pyq handled client-side from verified question bank
            _set_stage(supabase, gen_id, STAGES.get(out, out))
            meta = _meta()

            if out == "short":
                c = notes_service.build_short_notes(doc_text, payload.language, payload.exam_slug, payload.exam_name, meta_out=meta)
                _store_note(supabase, gen_id, user_id, payload.document_id, payload.exam_id, "short", payload.language, c.get("title", "Short Notes"), c, chapter_id=payload.chapter_id, provider=meta.get("provider"), model=meta.get("model"))
                cache["revision_src"] = c
            elif out == "detailed":
                c = notes_service.build_detailed_notes(doc_text, payload.language, payload.exam_slug, payload.exam_name, meta_out=meta)
                _store_note(supabase, gen_id, user_id, payload.document_id, payload.exam_id, "detailed", payload.language, c.get("title", "Detailed Notes"), c, chapter_id=payload.chapter_id, provider=meta.get("provider"), model=meta.get("model"))
            elif out == "revision":
                c = notes_service.build_revision(doc_text, payload.language, payload.exam_slug, payload.exam_name, meta_out=meta)
                _store_note(supabase, gen_id, user_id, payload.document_id, payload.exam_id, "revision", payload.language, "Complete Revision Notes", c, chapter_id=payload.chapter_id, provider=meta.get("provider"), model=meta.get("model"))
                cache["revision"] = c
            elif out == "onepager":
                rev_meta = _meta()
                rev = cache.get("revision")
                if rev is None:
                    rev = notes_service.build_revision(doc_text, payload.language, payload.exam_slug, payload.exam_name, max_chars=25_000, meta_out=rev_meta)
                sheet = {"one_page_sheet": rev.get("one_page_sheet", ""), "formulas": rev.get("formulas", [])}
                _track(rev_meta)
                meta = rev_meta if rev_meta else meta
                _store_note(supabase, gen_id, user_id, payload.document_id, payload.exam_id, "revision", payload.language, "One-Page Revision Sheet", sheet, chapter_id=payload.chapter_id, provider=meta.get("provider"), model=meta.get("model"))
            elif out == "flashcards":
                rev_meta = _meta()
                rev = cache.get("revision")
                if rev is None:
                    rev = notes_service.build_revision(doc_text, payload.language, payload.exam_slug, payload.exam_name, max_chars=25_000, meta_out=rev_meta)
                cards = {"flashcards": rev.get("flashcards", [])}
                _track(rev_meta)
                meta = rev_meta if rev_meta else meta
                _store_note(supabase, gen_id, user_id, payload.document_id, payload.exam_id, "flashcards", payload.language, "Flashcards", cards, chapter_id=payload.chapter_id, provider=meta.get("provider"), model=meta.get("model"))
            elif out == "topics":
                c = notes_service.build_topics(doc_text, payload.language, payload.exam_slug, payload.exam_name, meta_out=meta)
                rows = [{"document_id": payload.document_id, "owner_id": user_id,
                         "topic": t.get("topic", ""), "priority": t.get("priority", "medium"),
                         "reasoning": t.get("reasoning", "")} for t in c.get("topics", [])]
                if rows:
                    supabase.table("topic_analysis").insert(rows).execute()
                _store_note(supabase, gen_id, user_id, payload.document_id, payload.exam_id, "topics", payload.language, "Important Topics", c, chapter_id=payload.chapter_id, provider=meta.get("provider"), model=meta.get("model"))
            elif out == "mcq":
                c = notes_service.build_mcqs(doc_text, payload.language, payload.exam_slug, payload.exam_name, payload.mcq_count, meta_out=meta)
                rows = [{"document_id": payload.document_id, "owner_id": user_id, "generation_id": gen_id,
                         "book_chapter_id": payload.chapter_id,
                         "difficulty": q.get("difficulty", "medium"), "question": q.get("question", ""),
                         "options": q.get("options", []), "correct_option": _safe_int(q.get("correct_option", 0)),
                         "explanation": q.get("explanation", ""), "source_page": q.get("source_page"),
                         "provider": meta.get("provider"), "model": meta.get("model")}
                        for q in c.get("questions", [])]
                saved = supabase.table("generated_questions").insert(rows).execute().data or rows if rows else []
                _store_note(supabase, gen_id, user_id, payload.document_id, payload.exam_id, "mcq", payload.language, "Practice MCQs", {"questions": saved}, chapter_id=payload.chapter_id, provider=meta.get("provider"), model=meta.get("model"))

            _track(meta)

        _set_stage(supabase, gen_id, "Saving generated content")
        _finish_status("completed")
        try:
            supabase.table("ai_usage_logs").insert({
                "user_id": user_id, "feature": "smart_notes", "model": "+".join(models_used) or settings.openai_model,
                "document_id": payload.document_id,
            }).execute()
        except Exception:
            pass
    except Exception as e:
        logger.exception("notes generation %s failed", gen_id)
        _finish_status("failed", str(e))


def _allowed_memberships() -> set[str]:
    return {m.strip().lower() for m in settings.smart_notes_allowed_memberships.split(",") if m.strip()}


@router.post("/generate")
def generate(payload: GenerateIn, background_tasks: BackgroundTasks,
             supabase: Client = Depends(get_supabase),
             user_id: str = Depends(rate_limit_user("notes_generate", 20, 3600))):
    check_ai_quota(supabase, user_id)
    if not ai_service.chat_available():
        raise HTTPException(503, "No AI provider configured on server (set OPENAI_API_KEY or GEMINI_API_KEY)")

    import uuid as _uuid
    for label, val in (("document_id", payload.document_id), ("chapter_id", payload.chapter_id), ("exam_id", payload.exam_id)):
        if val:
            try:
                _uuid.UUID(str(val))
            except (ValueError, AttributeError, TypeError):
                raise HTTPException(400, f"Invalid {label}")

    outputs = [o for o in payload.outputs if o in VALID_OUTPUTS]
    if not outputs:
        raise HTTPException(400, "Select at least one output type")
    if not any(o != "pyq" for o in outputs):
        raise HTTPException(400, "Select at least one AI-generated note type; PYQs come from the verified question bank")

    membership = get_membership(supabase, user_id)
    if membership.lower() not in _allowed_memberships():
        raise HTTPException(403, "Smart Notes generation requires an eligible membership plan")

    # Duplicate-request prevention: reuse an in-flight generation for the
    # same document+chapter instead of starting a parallel job.
    inflight = supabase.table("notes_generations").select("id,status,book_chapter_id,selected_outputs,created_at") \
        .eq("owner_id", user_id).eq("document_id", payload.document_id) \
        .eq("status", "processing").order("created_at", desc=True).limit(5).execute().data or []
    for g in inflight:
        same_scope = (g.get("book_chapter_id") or None) == (payload.chapter_id or None)
        same_outputs = set(g.get("selected_outputs") or []) == set(outputs)
        if same_scope and same_outputs:
            return {"generation_id": g["id"], "status": "processing", "reused": True}

    chapter_title = None
    if payload.chapter_id:
        chapter = supabase.table("book_chapters").select("id,title,document_id,owner_id") \
            .eq("id", payload.chapter_id).eq("document_id", payload.document_id).eq("owner_id", user_id).single().execute()
        if not chapter.data:
            raise HTTPException(404, "Chapter not found")
        chapter_title = chapter.data.get("title")

    # validate doc ownership + readiness synchronously
    _get_doc_text(supabase, payload.document_id, user_id, payload.chapter_id)

    display_name = payload.exam_name or payload.exam_slug
    if chapter_title:
        display_name = f"{display_name} — {chapter_title}" if display_name else chapter_title

    gen = supabase.table("notes_generations").insert({
        "owner_id": user_id, "document_id": payload.document_id,
        "book_chapter_id": payload.chapter_id,
        "exam_id": payload.exam_id, "exam_name": display_name,
        "language": payload.language, "selected_outputs": outputs,
        "status": "processing", "stage": "Preparing document",
    }).execute()
    gen_id = gen.data[0]["id"]

    background_tasks.add_task(_process_generation, gen_id, payload, user_id)
    return {"generation_id": gen_id, "status": "processing"}


@router.get("/generations")
def list_generations(supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    res = supabase.table("notes_generations").select(
        "id,document_id,book_chapter_id,exam_name,language,selected_outputs,status,stage,error,created_at"
    ).eq("owner_id", user_id).order("created_at", desc=True).limit(50).execute()
    return {"generations": res.data}


@router.get("/generations/{gen_id}")
def get_generation(gen_id: str, supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    gen = supabase.table("notes_generations").select("*").eq("id", gen_id).eq("owner_id", user_id).single().execute()
    if not gen.data:
        raise HTTPException(404, "Generation not found")
    notes = supabase.table("generated_notes").select("id,note_type,title,language,content,book_chapter_id,created_at").eq("generation_id", gen_id).execute()
    return {"generation": gen.data, "notes": notes.data}


@router.get("/chapter/{chapter_id}/notes")
def chapter_notes(chapter_id: str, note_key: str | None = None, page: int = 1, page_size: int = 5,
                  supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    """Paginated notes for one detected book chapter. Content is fetched per note type."""
    chapter = supabase.table("book_chapters").select("id,document_id,chapter_index,title,owner_id") \
        .eq("id", chapter_id).eq("owner_id", user_id).single().execute()
    if not chapter.data:
        raise HTTPException(404, "Chapter not found")
    doc = supabase.table("uploaded_documents").select("owner_id").eq("id", chapter.data["document_id"]).single().execute()
    if not doc.data or doc.data["owner_id"] != user_id:
        raise HTTPException(403, "Document not accessible")

    if note_key == "pyq":
        return {"chapter": chapter.data, "note_key": "pyq", "notes": [], "external": True,
                "page": page, "page_size": page_size, "total": 0, "has_more": False}

    page = max(1, page)
    page_size = min(max(1, page_size), 20)
    fields = "id,note_type,title,language,content,generation_id,book_chapter_id,created_at"
    query = supabase.table("generated_notes").select(fields) \
        .eq("owner_id", user_id).eq("book_chapter_id", chapter_id).order("created_at", desc=True).limit(200)
    if note_key in NOTE_KEY_TYPES:
        query = query.eq("note_type", note_key)
    elif note_key in {"revision", "onepager"}:
        query = query.eq("note_type", "revision")
    rows = query.execute().data or []
    if note_key:
        rows = [r for r in rows if _note_key(r) == note_key]

    total = len(rows)
    start = (page - 1) * page_size
    page_rows = rows[start:start + page_size]

    gens = supabase.table("notes_generations").select("id,status,stage,selected_outputs,created_at") \
        .eq("owner_id", user_id).eq("book_chapter_id", chapter_id).order("created_at", desc=True).limit(20).execute().data or []
    completed = next((g for g in gens if g.get("status") == "completed"), None)
    latest = gens[0] if gens else None
    generation_id = (page_rows[0] or {}).get("generation_id") or (completed or latest or {}).get("id")

    return {
        "chapter": chapter.data,
        "note_key": note_key,
        "notes": page_rows,
        "generation_id": generation_id,
        "generation_status": (latest or {}).get("status"),
        "available_note_keys": sorted({_note_key(r) for r in rows}),
        "page": page,
        "page_size": page_size,
        "total": total,
        "has_more": start + page_size < total,
    }


@router.delete("/generations/{gen_id}")
def delete_generation(gen_id: str, supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    supabase.table("notes_generations").delete().eq("id", gen_id).eq("owner_id", user_id).execute()
    return {"deleted": True}


@router.get("/generations/{gen_id}/pdf")
def generation_pdf(gen_id: str, style: str = "clean",
                   supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    """Download the generation as a PDF. style=clean|notebook (handwritten)."""
    from fastapi.responses import Response
    from app.services import pdf_export
    if style not in ("clean", "notebook"):
        style = "clean"

    gen = supabase.table("notes_generations").select("*").eq("id", gen_id).eq("owner_id", user_id).single().execute()
    if not gen.data:
        raise HTTPException(404, "Generation not found")
    notes = supabase.table("generated_notes").select("note_type,title,content").eq("generation_id", gen_id).execute().data or []
    doc_title = None
    if gen.data.get("document_id"):
        d = supabase.table("uploaded_documents").select("title").eq("id", gen.data["document_id"]).single().execute()
        doc_title = d.data.get("title") if d.data else None
    pdf_bytes = pdf_export.build_pdf(gen.data, notes, doc_title, style=style)
    suffix = "-notebook" if style == "notebook" else ""
    return Response(content=pdf_bytes, media_type="application/pdf",
                    headers={"Content-Disposition": f'attachment; filename="exampath-notes{suffix}-{gen_id[:8]}.pdf"'})
