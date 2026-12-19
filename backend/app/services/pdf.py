"""PDF text extraction with PyMuPDF + OCR fallback for scanned pages."""
import io
import fitz  # PyMuPDF
import pytesseract
from PIL import Image

MAX_TEXT_CHARS_PAGE = 8000


def extract_pages(pdf_bytes: bytes, ocr_enabled: bool = True) -> list[dict]:
    """Return [{page_number, text, ocr_used}] for each page."""
    pages = []
    with fitz.open(stream=pdf_bytes, filetype="pdf") as doc:
        for i, page in enumerate(doc):
            text = page.get_text("text") or ""
            ocr_used = False
            # Heuristic: scanned page => very little extractable text
            if len(text.strip()) < 40 and ocr_enabled:
                text = _ocr_page(page)
                ocr_used = bool(text.strip())
            pages.append({
                "page_number": i + 1,
                "text_content": text.strip()[:MAX_TEXT_CHARS_PAGE],
                "ocr_used": ocr_used,
            })
    return pages


def _ocr_page(page) -> str:
    try:
        pix = page.get_pixmap(dpi=200)
        img = Image.open(io.BytesIO(pix.tobytes("png")))
        # Try Hindi+English if the tesseract language pack is installed
        for lang in ("hin+eng", "eng"):
            try:
                return pytesseract.image_to_string(img, lang=lang)
            except pytesseract.TesseractNotFoundError:
                raise
            except Exception:
                continue
        return ""
    except Exception:
        return ""


def chunk_pages(pages: list[dict], max_chars: int = 1200, overlap: int = 150) -> list[dict]:
    """Split page text into overlapping chunks for embedding."""
    chunks = []
    for p in pages:
        text = p["text_content"]
        if not text:
            continue
        start = 0
        idx = 0
        while start < len(text):
            end = min(start + max_chars, len(text))
            content = text[start:end]
            chunks.append({
                "page_number": p["page_number"],
                "chunk_index": idx,
                "content": content,
                "metadata": {"ocr_used": p["ocr_used"]},
            })
            if end == len(text):
                break
            start = end - overlap
            idx += 1
    return chunks
