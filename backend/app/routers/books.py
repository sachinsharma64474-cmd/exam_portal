"""Book search & import: find legally accessible books on the internet."""
import uuid
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from supabase import Client
from app.deps import get_supabase, get_user_id, get_membership
from app.services import books as book_service
from app.services import chapters as chapters_service

router = APIRouter(prefix="/api/books", tags=["books"])


@router.get("/search")
async def search(q: str, supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    if len(q.strip()) < 2:
        raise HTTPException(400, "Query too short")
    results = await book_service.search_books(q.strip())
    return {"results": results}


class ImportIn(BaseModel):
    identifier: str
    title: str | None = None


@router.post("/import")
async def import_book(payload: ImportIn, supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    """Fetch a public-domain book's text and register it as a document for the user."""
    membership = get_membership(supabase, user_id)
    if membership != "premium":
        raise HTTPException(403, "Book import requires Premium membership")

    import re as _re
    identifier = (payload.identifier or "").strip()
    if not _re.fullmatch(r"[A-Za-z0-9._-]{3,200}", identifier):
        raise HTTPException(400, "Invalid book identifier")

    try:
        book = await book_service.fetch_book_text(identifier)
    except ValueError as e:
        raise HTTPException(422, str(e))
    except Exception as e:
        raise HTTPException(502, f"Could not fetch book: {e}")

    # Split into pseudo-pages (~3000 chars each) and store as document_pages
    text = book["text"]
    page_size = 3000
    pages = []
    for i in range(0, len(text), page_size):
        pages.append({
            "document_id": None,  # set after insert
            "page_number": len(pages) + 1,
            "text_content": text[i:i + page_size],
            "ocr_used": False,
        })

    doc_id = str(uuid.uuid4())
    res = supabase.table("uploaded_documents").insert({
        "id": doc_id,
        "owner_id": user_id,
        "title": payload.title or book["title"],
        "original_filename": f"{book['title']} (internet import)",
        "storage_path": f"external/{doc_id}",
        "status": "processing",
        "language": "en",
    }).execute()

    try:
        for p in pages:
            p["document_id"] = doc_id
        # batch insert
        B = 100
        for i in range(0, len(pages), B):
            supabase.table("document_pages").insert(pages[i:i + B]).execute()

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
        supabase.table("uploaded_documents").update({"status": "failed", "error": str(e)[:500]}).eq("id", doc_id).execute()
        raise HTTPException(500, f"Failed to store book text: {e}")

    return {
        "document_id": doc_id,
        "title": book["title"],
        "pages": len(pages),
        "source_url": book["source_url"],
        "format": book["format"],
    }
