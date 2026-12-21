"""Find legally accessible books on the internet (archive.org / Open Library).

Only returns items that are publicly downloadable (public domain / open access).
Paywalled or lending-only items are rejected with a clear reason.
"""
import httpx

ARCHIVE_SEARCH = "https://archive.org/advancedsearch.php"
ARCHIVE_META = "https://archive.org/metadata/{identifier}"
OPENLIBRARY_SEARCH = "https://openlibrary.org/search.json"


async def search_books(query: str, rows: int = 8) -> list[dict]:
    """Search archive.org for downloadable texts. Returns candidate books."""
    results = []
    try:
        async with httpx.AsyncClient(timeout=15) as client:
            r = await client.get(ARCHIVE_SEARCH, params={
                "q": f'({query}) AND mediatype:texts AND NOT access-restricted-item:true',
                "fl[]": ["identifier", "title", "creator", "year", "description"],
                "rows": rows,
                "output": "json",
                "sort[]": "downloads desc",
            })
            docs = r.json().get("response", {}).get("docs", [])
            for d in docs:
                results.append({
                    "source": "archive.org",
                    "identifier": d.get("identifier"),
                    "title": d.get("title") or d.get("identifier"),
                    "author": d.get("creator"),
                    "year": d.get("year"),
                    "url": f"https://archive.org/details/{d.get('identifier')}",
                    "license": "public",
                })
    except Exception:
        pass

    # Open Library fallback (links to archive.org copies mostly)
    if not results:
        try:
            async with httpx.AsyncClient(timeout=15) as client:
                r = await client.get(OPENLIBRARY_SEARCH, params={"q": query, "limit": rows, "fields": "key,title,author_name,first_publish_year"})
                for d in r.json().get("docs", []):
                    results.append({
                        "source": "openlibrary",
                        "identifier": d.get("key", "").replace("/works/", ""),
                        "title": d.get("title"),
                        "author": (d.get("author_name") or [None])[0],
                        "year": d.get("first_publish_year"),
                        "url": f"https://openlibrary.org{d.get('key','')}",
                        "license": "check",
                    })
        except Exception:
            pass
    return results


MAX_DOWNLOAD_BYTES = 60 * 1024 * 1024  # 60 MB cap — prevents memory exhaustion


async def _get_capped(client: httpx.AsyncClient, url: str):
    """GET with a hard size cap; raises ValueError if the body is too large."""
    async with client.stream("GET", url) as r:
        r.raise_for_status()
        chunks = []
        total = 0
        async for chunk in r.aiter_bytes(1024 * 256):
            total += len(chunk)
            if total > MAX_DOWNLOAD_BYTES:
                raise ValueError("Book file is too large to import (>60 MB).")
            chunks.append(chunk)
        return b"".join(chunks), r


async def fetch_book_text(identifier: str) -> dict:
    """Download a book's full text from archive.org.
    Returns {title, text, source_url, format} or raises ValueError with reason."""
    async with httpx.AsyncClient(timeout=60, follow_redirects=True) as client:
        meta = (await client.get(ARCHIVE_META.format(identifier=identifier))).json()
        files = meta.get("files", [])
        metadata = meta.get("metadata", {})

        if metadata.get("access-restricted-item") == "true":
            raise ValueError("This book is lending-restricted on archive.org (borrow-only). We cannot generate notes from paid/restricted books.")

        # Prefer plain full text (djvu.txt) — most reliable; else a PDF derivative
        txt_file = next((f for f in files if f.get("name", "").endswith("_djvu.txt")), None)
        pdf_file = next((f for f in files if f.get("name", "").lower().endswith(".pdf") and "text" in f.get("name", "").lower()), None) \
            or next((f for f in files if f.get("name", "").lower().endswith(".pdf")), None)

        if txt_file:
            url = f"https://archive.org/download/{identifier}/{txt_file['name']}"
            body, _ = await _get_capped(client, url)
            text = body.decode("utf-8", errors="replace")
            if len(text) < 500:
                raise ValueError("Downloaded text is too short — this item may be scanned images without OCR text.")
            return {
                "title": metadata.get("title") or identifier,
                "text": text[:2_000_000],
                "format": "text",
                "source_url": f"https://archive.org/details/{identifier}",
            }

        if pdf_file:
            url = f"https://archive.org/download/{identifier}/{pdf_file['name']}"
            body, _ = await _get_capped(client, url)
            # extract via PyMuPDF
            import fitz, io
            doc = fitz.open(stream=body, filetype="pdf")
            parts = []
            for page in doc:
                parts.append(page.get_text("text") or "")
            text = "\n".join(parts).strip()
            if len(text) < 500:
                raise ValueError("PDF appears to be scanned images without a text layer — OCR required, which is not supported for external books.")
            return {
                "title": metadata.get("title") or identifier,
                "text": text[:2_000_000],
                "format": "pdf",
                "source_url": f"https://archive.org/details/{identifier}",
            }

        raise ValueError("No downloadable text or PDF found for this book on archive.org.")
