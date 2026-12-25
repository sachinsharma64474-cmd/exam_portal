import re
import uuid
from datetime import datetime, timezone
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, UploadFile, File, Form
from pydantic import BaseModel
from supabase import Client
from app.deps import get_supabase, get_user_id, get_membership, check_ai_quota
from app.config import get_settings
from app.services import pdf as pdf_service
from app.services import ai as ai_service
from app.services import chapters as chapters_service

router = APIRouter(prefix="/api/documents", tags=["documents"])
settings = get_settings()

ALLOWED_MIME = {"application/pdf"}
ALLOWED_EXT = {".pdf"}


@router.post("/upload")
async def upload_document(
    file: UploadFile = File(...),
    title: str = Form(default=""),
    supabase: Client = Depends(get_supabase),
    user_id: str = Depends(get_user_id),
):
    membership = get_membership(supabase, user_id)
    if membership != "premium":
        raise HTTPException(403, "PDF upload requires Premium membership")

    if file.content_type not in ALLOWED_MIME and not (file.filename or "").lower().endswith(".pdf"):
        raise HTTPException(400, "Only PDF files are allowed")

    data = await file.read()
    size_mb = len(data) / (1024 * 1024)
    if size_mb > settings.max_pdf_mb:
        raise HTTPException(413, f"File exceeds {settings.max_pdf_mb} MB limit")

    doc_id = str(uuid.uuid4())
    storage_path = f"{user_id}/{doc_id}/{file.filename}"

    # Store in Supabase Storage
    supabase.storage.from_("documents").upload(storage_path, data, {"content-type": "application/pdf"})

    # Create document row
    res = supabase.table("uploaded_documents").insert({
        "id": doc_id,
        "owner_id": user_id,
        "title": title or file.filename,
        "original_filename": file.filename,
        "storage_path": storage_path,
        "status": "processing",
    }).execute()

    # Synchronous extraction for now (move to background worker for large files)
    try:
        pages = pdf_service.extract_pages(data)
        if len(pages) > settings.max_pdf_pages:
            pages = pages[: settings.max_pdf_pages]

        supabase.table("document_pages").insert([
            {"document_id": doc_id, "page_number": p["page_number"],
             "text_content": p["text_content"], "ocr_used": p["ocr_used"]}
            for p in pages
        ]).execute()

        chunks = pdf_service.chunk_pages(pages)
        if chunks and ai_service.embeddings_available():
            # embed in batches to respect token limits
            BATCH = 50
            for i in range(0, len(chunks), BATCH):
                batch = chunks[i:i + BATCH]
                embs = ai_service.embed([c["content"] for c in batch])
                supabase.table("document_chunks").insert([
                    {"document_id": doc_id, "page_number": c["page_number"],
                     "chunk_index": c["chunk_index"], "content": c["content"],
                     "embedding": e, "metadata": c["metadata"]}
                    for c, e in zip(batch, embs)
                ]).execute()
        elif chunks:
            supabase.table("document_chunks").insert([
                {"document_id": doc_id, "page_number": c["page_number"],
                 "chunk_index": c["chunk_index"], "content": c["content"],
                 "metadata": c["metadata"]}
                for c in chunks
            ]).execute()

        # Detect and store chapters
        detected = chapters_service.detect_chapters(pages)
        if detected:
            supabase.table("book_chapters").insert([
                {
                    "document_id": doc_id,
                    "owner_id": user_id,
                    "chapter_index": ch["chapter_index"],
                    "title": ch["title"],
                    "start_page": ch["start_page"],
                    "end_page": ch["end_page"],
                    "topics": ch.get("topics", []),
                    "syllabus_match": ch.get("syllabus_match", {}),
                }
                for ch in detected
            ]).execute()

        supabase.table("uploaded_documents").update({
            "status": "completed", "page_count": len(pages),
        }).eq("id", doc_id).execute()
    except Exception as e:
        supabase.table("uploaded_documents").update({
            "status": "failed", "error": str(e)[:500],
        }).eq("id", doc_id).execute()
        raise HTTPException(500, f"PDF processing failed: {e}")

    return {"document_id": doc_id, "pages": len(pages), "status": "completed"}


OUTPUT_KEYS = ["short", "detailed", "topics", "pyq", "mcq", "revision", "onepager", "flashcards"]
NOTE_KEY_TYPES = {
    "short": "short", "detailed": "detailed", "topics": "topics", "mcq": "mcq", "flashcards": "flashcards",
}


def _page_window(page: int, page_size: int) -> tuple[int, int]:
    page = max(1, page)
    page_size = min(max(1, page_size), 50)
    start = (page - 1) * page_size
    return start, start + page_size - 1


def _owned_document(supabase: Client, doc_id: str, user_id: str):
    res = supabase.table("uploaded_documents").select("id,title,page_count,owner_id").eq("id", doc_id).eq("owner_id", user_id).single().execute()
    if not res.data:
        raise HTTPException(404, "Document not found")
    return res.data


def _owned_chapter(supabase: Client, doc_id: str, chapter_id: str, user_id: str):
    res = supabase.table("book_chapters").select("*").eq("id", chapter_id).eq("document_id", doc_id).eq("owner_id", user_id).single().execute()
    if not res.data:
        raise HTTPException(404, "Chapter not found")
    return res.data


def _note_key(note: dict) -> str:
    note_type = note.get("note_type")
    title = str(note.get("title") or "")
    if note_type == "revision":
        if re.search(r"one.?page", title, re.I):
            return "onepager"
        return "revision"
    return NOTE_KEY_TYPES.get(note_type, note_type or "notes")


def _chapter_note_status(chapter: dict, notes: list[dict], generations: list[dict], exam_id: str | None) -> dict:
    generated = {_note_key(n) for n in notes}
    chapter_gens = [g for g in generations if g.get("book_chapter_id") == chapter.get("id")]
    latest = chapter_gens[0] if chapter_gens else None
    selected = set((latest or {}).get("selected_outputs") or [])
    latest_status = (latest or {}).get("status")
    status = {}
    for key in OUTPUT_KEYS:
        if key == "pyq":
            status[key] = "available" if exam_id else "not_applicable"
        elif key in generated:
            status[key] = "generated"
        elif latest_status == "processing" and key in selected:
            status[key] = "processing"
        elif latest_status == "failed" and key in selected:
            status[key] = "failed"
        else:
            status[key] = "pending"
    completed_gen = next((g for g in chapter_gens if g.get("status") == "completed"), None)
    return {
        "note_status": status,
        "generated_note_types": sorted(generated),
        "latest_generation_id": (completed_gen or latest or {}).get("id"),
        "latest_generation_status": latest_status,
    }


def _latest_syllabus(supabase: Client, exam_id: str | None):
    if not exam_id:
        return None
    res = supabase.table("exam_syllabi").select("id,exam_id,version,content,status,created_at") \
        .eq("exam_id", exam_id).eq("status", "published").order("version", desc=True).limit(1).execute()
    return (res.data or [None])[0]


@router.get("")
def list_documents(page: int = 1, page_size: int = 50,
                   supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    start, end = _page_window(page, page_size)
    res = supabase.table("uploaded_documents").select(
        "id,title,original_filename,page_count,status,created_at", count="exact"
    ).eq("owner_id", user_id).order("created_at", desc=True).range(start, end).execute()
    total = res.count or 0
    return {"documents": res.data or [], "page": page, "page_size": page_size,
            "total": total, "has_more": end + 1 < total}


@router.get("/search")
def search_notes(q: str, doc_id: str | None = None, chapter_id: str | None = None,
                 note_key: str | None = None, exam_id: str | None = None,
                 include_pages: bool = False, page: int = 1, page_size: int = 20,
                 supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    """Search the user's generated notes, chapter titles, pages, and verified PYQs.

    Notes are searched server-side through generated_notes.search_text. Results are
    paginated; page/PYQ sections are optional so a search never dumps a whole book.
    """
    query = (q or "").strip()
    if len(query) < 2:
        return {"results": [], "chapter_results": [], "page_results": [], "pyq_results": [],
                "page": page, "page_size": page_size, "notes_total": 0, "has_more": False}
    start, end = _page_window(page, page_size)
    pattern = query.lower().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    like = f"%{pattern}%"

    doc = None
    if doc_id:
        doc = _owned_document(supabase, doc_id, user_id)
    chapter = None
    if chapter_id:
        if not doc_id:
            ch = supabase.table("book_chapters").select("document_id").eq("id", chapter_id).eq("owner_id", user_id).single().execute()
            if not ch.data:
                raise HTTPException(404, "Chapter not found")
            doc_id = ch.data["document_id"]
            doc = _owned_document(supabase, doc_id, user_id)
        chapter = _owned_chapter(supabase, doc_id, chapter_id, user_id)

    notes_query = supabase.table("generated_notes").select(
        "id,note_type,title,content,document_id,generation_id,book_chapter_id,created_at", count="exact"
    ).eq("owner_id", user_id).ilike("search_text", like).order("created_at", desc=True).range(start, end)
    if doc_id:
        notes_query = notes_query.eq("document_id", doc_id)
    if chapter_id:
        notes_query = notes_query.eq("book_chapter_id", chapter_id)
    storage_type = None
    if note_key in NOTE_KEY_TYPES:
        storage_type = NOTE_KEY_TYPES[note_key]
    elif note_key:
        storage_type = note_key
    if storage_type:
        notes_query = notes_query.eq("note_type", storage_type)
    notes_res = notes_query.execute()

    chapter_ids = sorted({n.get("book_chapter_id") for n in (notes_res.data or []) if n.get("book_chapter_id")})
    doc_ids = sorted({n.get("document_id") for n in (notes_res.data or []) if n.get("document_id")})
    chapter_map = {}
    if chapter_ids:
        chapter_map = {c["id"]: c for c in (supabase.table("book_chapters")
            .select("id,chapter_index,title,document_id").eq("owner_id", user_id).in_("id", chapter_ids).execute().data or [])}
    doc_map = {}
    if doc_ids:
        doc_map = {d["id"]: d for d in (supabase.table("uploaded_documents")
            .select("id,title").eq("owner_id", user_id).in_("id", doc_ids).execute().data or [])}

    results = []
    for note in notes_res.data or []:
        snippet, location = _content_snippet(note.get("content"), query)
        ch = chapter_map.get(note.get("book_chapter_id")) or {}
        results.append({
            "type": "note",
            "note_type": note.get("note_type"),
            "note_key": _note_key(note),
            "title": note.get("title"),
            "snippet": snippet,
            "location": location,
            "document_id": note.get("document_id"),
            "document_title": (doc_map.get(note.get("document_id")) or {}).get("title"),
            "chapter_id": note.get("book_chapter_id"),
            "chapter_title": ch.get("title"),
            "chapter_index": ch.get("chapter_index"),
            "generation_id": note.get("generation_id"),
        })

    chapter_query = supabase.table("book_chapters").select(
        "id,document_id,chapter_index,title,start_page,end_page", count="exact"
    ).eq("owner_id", user_id).ilike("title", like).order("chapter_index").range(start, end)
    if doc_id:
        chapter_query = chapter_query.eq("document_id", doc_id)
    chapters_res = chapter_query.execute()
    chapter_results = [{
        "type": "chapter", "chapter_id": c["id"], "document_id": c["document_id"],
        "chapter_index": c.get("chapter_index"), "title": c.get("title"),
        "snippet": c.get("title"), "location": "chapter_title",
    } for c in chapters_res.data or []]

    page_results = []
    if include_pages:
        if not doc_id:
            docs = supabase.table("uploaded_documents").select("id").eq("owner_id", user_id).limit(500).execute().data or []
            doc_ids_all = [d["id"] for d in docs]
        else:
            doc_ids_all = [doc_id]
        if doc_ids_all:
            pages_res = supabase.table("document_pages").select("document_id,page_number,text_content", count="exact") \
                .in_("document_id", doc_ids_all).ilike("text_content", like).order("page_number").range(start, end).execute()
            page_results = [{
                "type": "page", "document_id": p.get("document_id"), "page_number": p.get("page_number"),
                "title": f"Page {p.get('page_number')}", "snippet": _text_snippet(p.get("text_content") or "", query),
                "location": "page_text",
            } for p in pages_res.data or []]

    pyq_results = []
    if exam_id:
        or_pattern = ",".join(f"{col}.ilike.{like}" for col in ["question_text", "topic", "correct_answer", "explanation"])
        pyq_res = supabase.table("question_bank").select("id,exam_id,subject_id,topic,question_text,options,correct_answer,explanation,source_reference") \
            .eq("exam_id", exam_id).or_(or_pattern).limit(page_size).execute()
        pyq_results = [{
            "type": "pyq", "id": qrow.get("id"), "title": qrow.get("topic") or "Previous-year question",
            "snippet": _text_snippet(qrow.get("question_text") or "", query), "topic": qrow.get("topic"),
            "correct_answer": qrow.get("correct_answer"), "location": "question_bank",
        } for qrow in pyq_res.data or []]

    notes_total = notes_res.count or 0
    return {
        "results": results,
        "chapter_results": chapter_results,
        "page_results": page_results,
        "pyq_results": pyq_results,
        "page": page,
        "page_size": page_size,
        "notes_total": notes_total,
        "has_more": end + 1 < notes_total,
    }


def _iter_strings(obj, path=""):
    if isinstance(obj, dict):
        for key, value in obj.items():
            yield from _iter_strings(value, f"{path}.{key}" if path else str(key))
    elif isinstance(obj, list):
        for i, value in enumerate(obj):
            yield from _iter_strings(value, f"{path}[{i}]")
    elif isinstance(obj, str):
        yield path, obj


def _text_snippet(text: str, query: str, radius: int = 45) -> str:
    idx = text.lower().find(query.lower())
    if idx < 0:
        return text[:160]
    start = max(0, idx - radius)
    end = min(len(text), idx + len(query) + radius)
    prefix = "..." if start else ""
    suffix = "..." if end < len(text) else ""
    return f"{prefix}{text[start:end].strip()}{suffix}"


def _content_snippet(content, query: str) -> tuple[str, str]:
    preferred = ("heading", "topic", "question", "formula", "front", "back", "definition", "fact", "key_fact")
    best = None
    for path, text in _iter_strings(content or {}):
        if query.lower() not in text.lower():
            continue
        score = 0 if any(word in path.lower() for word in preferred) else 1
        candidate = (score, len(text), path, _text_snippet(text, query))
        if best is None or candidate[:3] < best[:3]:
            best = candidate
    if best:
        return best[3], best[2]
    return "", "content"


@router.get("/{doc_id}")
def get_document(doc_id: str, supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    res = supabase.table("uploaded_documents").select("*").eq("id", doc_id).eq("owner_id", user_id).single().execute()
    if not res.data:
        raise HTTPException(404, "Document not found")
    return res.data


@router.delete("/{doc_id}")
def delete_document(doc_id: str, supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    doc = supabase.table("uploaded_documents").select("storage_path").eq("id", doc_id).eq("owner_id", user_id).single().execute()
    if not doc.data:
        raise HTTPException(404, "Document not found")
    supabase.storage.from_("documents").remove([doc.data["storage_path"]])
    supabase.table("uploaded_documents").delete().eq("id", doc_id).eq("owner_id", user_id).execute()
    return {"deleted": True}


@router.get("/{doc_id}/chapters")
def get_document_chapters(doc_id: str, exam_id: str | None = None, page: int = 1, page_size: int = 50,
                          supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    """Paginated detected chapters with notes status, progress, and syllabus evidence."""
    doc = _owned_document(supabase, doc_id, user_id)
    start, end = _page_window(page, page_size)
    fields = "id,document_id,owner_id,chapter_index,title,start_page,end_page,topics,syllabus_match,created_at"
    res = supabase.table("book_chapters").select(fields, count="exact") \
        .eq("document_id", doc_id).order("chapter_index").range(start, end).execute()
    rows = res.data or []
    chapter_ids = [c["id"] for c in rows]

    progress_map = {}
    notes_by_chapter: dict[str, list[dict]] = {}
    gens_by_doc: list[dict] = []
    if chapter_ids:
        progress = supabase.table("book_chapter_progress").select("book_chapter_id,completed,completed_at,last_opened_at") \
            .eq("user_id", user_id).eq("document_id", doc_id).in_("book_chapter_id", chapter_ids).execute().data or []
        progress_map = {p["book_chapter_id"]: p for p in progress}
        notes = supabase.table("generated_notes").select("book_chapter_id,note_type,title,generation_id,created_at") \
            .eq("owner_id", user_id).eq("document_id", doc_id).in_("book_chapter_id", chapter_ids) \
            .order("created_at", desc=True).limit(500).execute().data or []
        for note in notes:
            notes_by_chapter.setdefault(note.get("book_chapter_id"), []).append(note)
        gens_by_doc = supabase.table("notes_generations").select("id,book_chapter_id,status,stage,selected_outputs,created_at") \
            .eq("owner_id", user_id).eq("document_id", doc_id).in_("book_chapter_id", chapter_ids) \
            .order("created_at", desc=True).limit(200).execute().data or []

    syllabus = _latest_syllabus(supabase, exam_id)
    syllabus_summary = None
    match_by_id = {}
    if syllabus:
        all_chapters = supabase.table("book_chapters").select("id,chapter_index,title,topics") \
            .eq("document_id", doc_id).order("chapter_index").execute().data or []
        mapped = chapters_service.syllabus_map([dict(c) for c in all_chapters], syllabus.get("content") or {})
        match_by_id = {c["id"]: c.get("syllabus_match") or {} for c in all_chapters}
        syllabus_summary = {
            "exam_id": syllabus.get("exam_id"), "version": syllabus.get("version"),
            "status": syllabus.get("status"), **mapped,
        }

    chapters = []
    for ch in rows:
        ch = dict(ch)
        if syllabus:
            ch["syllabus_match"] = match_by_id.get(ch["id"], ch.get("syllabus_match") or {})
        progress = progress_map.get(ch["id"], {})
        ch.update(_chapter_note_status(ch, notes_by_chapter.get(ch["id"], []), gens_by_doc, exam_id))
        ch["progress"] = {
            "completed": bool(progress.get("completed")),
            "completed_at": progress.get("completed_at"),
            "last_opened_at": progress.get("last_opened_at"),
        }
        chapters.append(ch)

    total = res.count or 0
    return {
        "document": {"id": doc["id"], "title": doc.get("title"), "page_count": doc.get("page_count")},
        "chapters": chapters,
        "page": page,
        "page_size": page_size,
        "total": total,
        "has_more": end + 1 < total,
        "syllabus": syllabus_summary,
    }


class ChapterCreateIn(BaseModel):
    title: str
    start_page: int
    end_page: int
    chapter_index: int | None = None


@router.post("/{doc_id}/chapters")
def create_book_chapter(doc_id: str, payload: ChapterCreateIn,
                        supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    """Manual chapter entry when detection missed a chapter. User supplies the title."""
    doc = _owned_document(supabase, doc_id, user_id)
    title = payload.title.strip()
    if not title:
        raise HTTPException(400, "Chapter title cannot be empty")
    if payload.start_page < 1 or payload.end_page < payload.start_page:
        raise HTTPException(400, "Invalid page range")
    if doc.get("page_count") and payload.end_page > int(doc["page_count"]):
        raise HTTPException(400, "Chapter pages exceed document page count")
    if payload.chapter_index is None:
        latest = supabase.table("book_chapters").select("chapter_index").eq("document_id", doc_id).order("chapter_index", desc=True).limit(1).execute()
        chapter_index = ((latest.data or [{}])[0].get("chapter_index") or 0) + 1
    else:
        chapter_index = payload.chapter_index
    res = supabase.table("book_chapters").insert({
        "document_id": doc_id, "owner_id": user_id, "chapter_index": chapter_index,
        "title": title[:300], "start_page": payload.start_page, "end_page": payload.end_page,
        "topics": [], "syllabus_match": {},
    }).execute()
    return {"chapter": (res.data or [{}])[0]}


class ChapterUpdateIn(BaseModel):
    title: str | None = None
    start_page: int | None = None
    end_page: int | None = None


@router.patch("/{doc_id}/chapters/{chapter_id}")
def update_book_chapter(doc_id: str, chapter_id: str, payload: ChapterUpdateIn,
                        supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    """Manual correction for imperfect chapter detection. Never invents titles."""
    _owned_document(supabase, doc_id, user_id)
    chapter = _owned_chapter(supabase, doc_id, chapter_id, user_id)
    updates = {}
    if payload.title is not None:
        title = payload.title.strip()
        if not title:
            raise HTTPException(400, "Chapter title cannot be empty")
        updates["title"] = title[:300]
    if payload.start_page is not None or payload.end_page is not None:
        start = payload.start_page if payload.start_page is not None else chapter.get("start_page")
        end = payload.end_page if payload.end_page is not None else chapter.get("end_page")
        if start is None or end is None or start < 1 or end < start:
            raise HTTPException(400, "Invalid page range")
        updates["start_page"] = start
        updates["end_page"] = end
    if not updates:
        raise HTTPException(400, "No chapter fields to update")
    res = supabase.table("book_chapters").update(updates).eq("id", chapter_id).eq("document_id", doc_id).eq("owner_id", user_id).execute()
    return {"chapter": (res.data or [chapter])[0]}


class ChapterProgressIn(BaseModel):
    action: str


@router.post("/{doc_id}/chapters/{chapter_id}/progress")
def update_chapter_progress(doc_id: str, chapter_id: str, payload: ChapterProgressIn,
                            supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    """Explicit open/complete actions. Opening never marks a chapter completed."""
    _owned_document(supabase, doc_id, user_id)
    chapter = _owned_chapter(supabase, doc_id, chapter_id, user_id)
    action = payload.action.strip().lower()
    if action not in {"open", "complete", "uncomplete"}:
        raise HTTPException(400, "action must be open, complete, or uncomplete")

    now = datetime.now(timezone.utc).isoformat()
    existing = supabase.table("book_chapter_progress").select("*") \
        .eq("user_id", user_id).eq("book_chapter_id", chapter_id).single().execute().data
    if action == "open":
        updates = {"last_opened_at": now}
        insert = {"user_id": user_id, "book_chapter_id": chapter_id, "document_id": doc_id,
                  "last_opened_at": now, "completed": False}
    elif action == "complete":
        updates = {"completed": True, "completed_at": now, "last_opened_at": now}
        insert = {"user_id": user_id, "book_chapter_id": chapter_id, "document_id": doc_id,
                  "last_opened_at": now, "completed": True, "completed_at": now}
    else:
        updates = {"completed": False, "completed_at": None}
        insert = {"user_id": user_id, "book_chapter_id": chapter_id, "document_id": doc_id,
                  "completed": False, "completed_at": None}

    if existing:
        res = supabase.table("book_chapter_progress").update(updates) \
            .eq("user_id", user_id).eq("book_chapter_id", chapter_id).execute()
        row = (res.data or [existing])[0]
    else:
        res = supabase.table("book_chapter_progress").insert(insert).execute()
        row = (res.data or [{}])[0]
    return {"progress": row, "chapter_id": chapter["id"], "document_id": doc_id}


class ChapterRegenerateIn(BaseModel):
    outputs: list[str] | None = None
    language: str = "hinglish"
    exam_id: str | None = None
    exam_name: str | None = None
    exam_slug: str | None = None
    mcq_count: int = 10


@router.post("/{doc_id}/chapters/{chapter_index}/regenerate")
def regenerate_chapter_notes(
    doc_id: str,
    chapter_index: int,
    background_tasks: BackgroundTasks,
    payload: ChapterRegenerateIn | None = None,
    supabase: Client = Depends(get_supabase),
    user_id: str = Depends(get_user_id),
):
    """Regenerate notes for one chapter through the same async pipeline as /api/ai/generate.

    The stored chapter title/page range is never rewritten here — manual corrections
    are authoritative. chapter_index is kept for backward compatibility; the chapter
    row is still verified against the owned document.
    """
    from app.routers import notes_gen as notes_gen_router
    from app.services import ai as ai_service

    payload = payload or ChapterRegenerateIn()
    doc = supabase.table("uploaded_documents").select("id,owner_id,status") \
        .eq("id", doc_id).eq("owner_id", user_id).single().execute()
    if not doc.data:
        raise HTTPException(404, "Document not found")
    if doc.data.get("status") != "completed":
        raise HTTPException(400, f"Document is not ready (status: {doc.data.get('status')})")

    ch_rows = supabase.table("book_chapters").select("*").eq("document_id", doc_id) \
        .eq("chapter_index", chapter_index).eq("owner_id", user_id).order("created_at").limit(1).execute().data or []
    if not ch_rows:
        raise HTTPException(404, "Chapter not found")
    ch = {"data": ch_rows[0]}

    check_ai_quota(supabase, user_id)
    if get_membership(supabase, user_id).lower() not in notes_gen_router._allowed_memberships():
        raise HTTPException(403, "Smart Notes generation requires an eligible membership plan")
    if not ai_service.chat_available():
        raise HTTPException(503, "No AI provider configured on server")

    default_outputs = ["short", "detailed", "topics", "revision", "onepager", "flashcards", "mcq"]
    requested = payload.outputs if payload.outputs is not None else default_outputs
    outputs = [o for o in requested if o in notes_gen_router.VALID_OUTPUTS and o != "pyq"]
    if not outputs:
        raise HTTPException(400, "Select at least one AI-generated note type; PYQs come from the verified question bank")

    display_name = payload.exam_name or payload.exam_slug
    chapter_label = f"Chapter {chapter_index}: {ch.data.get('title')}"
    display_name = f"{display_name} — {chapter_label}" if display_name else chapter_label

    gen = supabase.table("notes_generations").insert({
        "owner_id": user_id,
        "document_id": doc_id,
        "book_chapter_id": ch.data["id"],
        "exam_id": payload.exam_id,
        "exam_name": display_name,
        "language": payload.language,
        "selected_outputs": outputs,
        "status": "processing",
        "stage": "Queued",
    }).execute()
    gen_id = gen.data[0]["id"]

    gen_payload = notes_gen_router.GenerateIn(
        document_id=doc_id,
        chapter_id=ch.data["id"],
        exam_id=payload.exam_id,
        exam_name=payload.exam_name,
        exam_slug=payload.exam_slug,
        language=payload.language,
        outputs=outputs,
        mcq_count=payload.mcq_count,
    )
    if background_tasks is None:
        background_tasks = BackgroundTasks()
    background_tasks.add_task(notes_gen_router._process_generation, gen_id, gen_payload, user_id)

    return {"generation_id": gen_id, "status": "processing"}


