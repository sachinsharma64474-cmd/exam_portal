"""Generate a downloadable PDF from a notes generation.
Uses Noto Sans Devanagari (bundled in backend/fonts/) so Hindi renders correctly.
"""
import io
import os
import re
from datetime import datetime

from reportlab.lib.pagesizes import A4
from reportlab.lib.units import mm
from reportlab.lib import colors
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle
from reportlab.lib.styles import ParagraphStyle

FONT_DIR = os.path.join(os.path.dirname(__file__), "..", "..", "fonts")
DEV_FONT = os.path.join(FONT_DIR, "NotoSansDevanagari.ttf")
KALAM_FONT = os.path.join(FONT_DIR, "Kalam-Regular.ttf")
KALAM_BOLD = os.path.join(FONT_DIR, "Kalam-Bold.ttf")

_registered = False


def _register_fonts():
    global _registered
    if _registered:
        return
    if os.path.exists(DEV_FONT):
        pdfmetrics.registerFont(TTFont("Dev", DEV_FONT))
        pdfmetrics.registerFont(TTFont("Dev-Bold", DEV_FONT))  # same file; bold simulated
    if os.path.exists(KALAM_FONT):
        pdfmetrics.registerFont(TTFont("Kal", KALAM_FONT))
    if os.path.exists(KALAM_BOLD):
        pdfmetrics.registerFont(TTFont("Kal-Bold", KALAM_BOLD))
    _registered = True


def _esc(text) -> str:
    s = str(text if text is not None else "")
    s = s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
    return s


def _has_devanagari(text: str) -> bool:
    return bool(re.search(r"[\u0900-\u097F]", text or ""))


def _styles(notebook: bool = False):
    dev = os.path.exists(DEV_FONT)
    kalam = os.path.exists(KALAM_FONT)
    if notebook and kalam:
        body_f, head_f, bold_f = "Kal", "Kal-Bold", "Kal-Bold"
        ink = colors.HexColor("#1f2937")
        blue = colors.HexColor("#1d4ed8")
        red = colors.HexColor("#dc2626")
        return {
            "title": ParagraphStyle("t", fontName="Kal-Bold", fontSize=20, textColor=blue, spaceAfter=6),
            "h1": ParagraphStyle("h1", fontName="Kal-Bold", fontSize=14, textColor=blue, spaceBefore=12, spaceAfter=4),
            "h2": ParagraphStyle("h2", fontName="Kal-Bold", fontSize=12, textColor=blue, spaceBefore=9, spaceAfter=3),
            "body": ParagraphStyle("b", fontName="Kal", fontSize=11, leading=17, textColor=ink, spaceAfter=5),
            "small": ParagraphStyle("s", fontName="Kal", fontSize=9, textColor=colors.HexColor("#6b7280"), spaceAfter=4),
            "bullet": ParagraphStyle("bl", fontName="Kal", fontSize=11, leading=17, textColor=ink, leftIndent=14, spaceAfter=3),
            "mark": ParagraphStyle("mk", fontName="Kal", fontSize=11, leading=17, textColor=ink, leftIndent=14, spaceAfter=3,
                                   backColor=colors.HexColor("#fef08a")),
            "formula": ParagraphStyle("fx", fontName="Kal-Bold", fontSize=11.5, leading=17, textColor=colors.HexColor("#0f172a"),
                                      borderColor=colors.HexColor("#64748b"), borderWidth=1, borderPadding=5,
                                      backColor=colors.HexColor("#fffbeb"), spaceAfter=5),
            "red": ParagraphStyle("rd", fontName="Kal", fontSize=11, leading=17, textColor=red, spaceAfter=4),
        }
    font = "Dev" if dev else "Helvetica"
    bold = "Dev-Bold" if dev else "Helvetica-Bold"
    return {
        "title": ParagraphStyle("t", fontName=bold, fontSize=18, textColor=colors.HexColor("#1b325f"), spaceAfter=6),
        "h1": ParagraphStyle("h1", fontName=bold, fontSize=13, textColor=colors.HexColor("#1f6feb"), spaceBefore=10, spaceAfter=4),
        "h2": ParagraphStyle("h2", fontName=bold, fontSize=11, textColor=colors.HexColor("#16294f"), spaceBefore=8, spaceAfter=3),
        "body": ParagraphStyle("b", fontName=font, fontSize=9.5, leading=13, spaceAfter=4),
        "small": ParagraphStyle("s", fontName=font, fontSize=8, textColor=colors.grey, spaceAfter=4),
        "bullet": ParagraphStyle("bl", fontName=font, fontSize=9.5, leading=13, leftIndent=12, spaceAfter=2),
    }


def _story_for_content(content, st, story, notebook: bool = False):
    """Render arbitrary generated JSON content into platypus flowables."""
    if isinstance(content, str):
        story.append(Paragraph(_esc(content)[:4000], st["body"]))
        return
    if not isinstance(content, dict):
        story.append(Paragraph(_esc(str(content)[:4000]), st["body"]))
        return

    fact_style = st.get("mark", st["bullet"]) if notebook else st["bullet"]
    fstyle = st.get("formula", st["bullet"]) if notebook else st["bullet"]

    if content.get("title"):
        story.append(Paragraph(_esc(content["title"]), st["h1"]))

    # short notes shape
    for ch in content.get("chapters", []) or []:
        story.append(Paragraph(_esc(ch.get("heading", "Chapter")), st["h2"]))
        if ch.get("summary"):
            story.append(Paragraph(_esc(ch["summary"]), st["body"]))
        for b in ch.get("bullets", []) or []:
            story.append(Paragraph("• " + _esc(b), st["bullet"]))
        for f in ch.get("key_facts", []) or []:
            story.append(Paragraph("★ " + _esc(f), fact_style))

    # detailed shape
    for sec in content.get("sections", []) or []:
        story.append(Paragraph(_esc(sec.get("topic", "Topic")), st["h2"]))
        if sec.get("explanation"):
            story.append(Paragraph(_esc(sec["explanation"]), st["body"]))
        for ex in sec.get("examples", []) or []:
            story.append(Paragraph("Example: " + _esc(ex), st["bullet"]))
        for kc in sec.get("key_concepts", []) or []:
            story.append(Paragraph("• " + _esc(kc), st["bullet"]))
        for f in sec.get("facts", []) or []:
            story.append(Paragraph("★ " + _esc(f), fact_style))

    # topics
    red = st.get("red")
    for t in content.get("topics", []) or []:
        pr = (t.get("priority") or "").upper()
        txt = f"[{_esc(pr)}] {_esc(t.get('topic',''))} — {_esc(t.get('reasoning',''))}"
        if notebook and pr == "HIGH" and red:
            story.append(Paragraph(txt, red))
        else:
            story.append(Paragraph(txt, st["bullet"]))

    # revision
    for key, label in [("complete_revision", "Complete Revision"), ("one_page_sheet", "One-Page Sheet"), ("one_pager", "One-Page Sheet")]:
        if content.get(key):
            story.append(Paragraph(_esc(label), st["h2"]))
            story.append(Paragraph(_esc(content[key]), st["body"]))
    for f in content.get("formulas", []) or []:
        story.append(Paragraph("ƒ " + _esc(f), fstyle))
    for fc in content.get("flashcards", []) or []:
        story.append(Paragraph(f"Q: {_esc(fc.get('front',''))}<br/>A: {_esc(fc.get('back',''))}", st["bullet"]))

    # mcqs
    for i, q in enumerate(content.get("questions", []) or [], 1):
        opts = q.get("options") or []
        correct = q.get("correct_option")
        story.append(Paragraph(f"Q{i}. {_esc(q.get('question',''))}", st["h2"]))
        for j, o in enumerate(opts):
            mark = " ✓" if j == correct else ""
            story.append(Paragraph(f"{'ABCD'[j] if j < 4 else j}. {_esc(o)}{mark}", st["bullet"]))
        if q.get("explanation"):
            story.append(Paragraph("Explanation: " + _esc(q["explanation"]), st["small"]))
        if q.get("source_page"):
            story.append(Paragraph(f"Source: page {q['source_page']}", st["small"]))


def _notebook_page(canvas, _doc):
    """Draw notebook paper: cream bg, horizontal rules, red margin line."""
    w, h = A4
    canvas.saveState()
    canvas.setFillColor(colors.HexColor("#fdf8ec"))
    canvas.rect(0, 0, w, h, fill=1, stroke=0)
    canvas.setStrokeColor(colors.HexColor("#bfdbfe"))
    canvas.setLineWidth(0.4)
    y = 24*mm
    while y < h - 10*mm:
        canvas.line(15*mm, y, w - 12*mm, y)
        y += 8*mm
    # red margin line
    canvas.setStrokeColor(colors.HexColor("#f87171"))
    canvas.setLineWidth(0.8)
    canvas.line(20*mm, 10*mm, 20*mm, h - 10*mm)
    canvas.restoreState()


def build_pdf(generation: dict, notes: list[dict], doc_title: str | None, style: str = "clean") -> bytes:
    _register_fonts()
    notebook = style == "notebook" and os.path.exists(KALAM_FONT)
    st = _styles(notebook=notebook)
    buf = io.BytesIO()
    if notebook:
        doc = SimpleDocTemplate(buf, pagesize=A4, leftMargin=24*mm, rightMargin=14*mm, topMargin=16*mm, bottomMargin=16*mm,
                                title=f"ExamPath MP Notes — {generation.get('exam_name') or ''}")
    else:
        doc = SimpleDocTemplate(buf, pagesize=A4, leftMargin=18*mm, rightMargin=18*mm, topMargin=16*mm, bottomMargin=16*mm,
                                title=f"ExamPath MP Notes — {generation.get('exam_name') or ''}")
    story = []

    if notebook:
        story.append(Paragraph("📓 ExamPath MP — Smart Notes", st["title"]))
        story.append(Paragraph("<i>Handwritten Notebook Edition</i>", st["small"]))
    else:
        story.append(Paragraph("ExamPath MP — Smart Notes", st["title"]))
    meta = [
        f"Exam: {generation.get('exam_name') or 'General'}",
        f"Source: {doc_title or 'Uploaded document'}",
        f"Language: {generation.get('language')}",
        f"Generated: {datetime.now().strftime('%d %b %Y')}",
    ]
    for m in meta:
        story.append(Paragraph(_esc(m), st["small"]))
    story.append(Spacer(1, 6))

    for n in notes:
        story.append(Paragraph(_esc(n.get("title") or n.get("note_type", "Notes").title()), st["h1"]))
        _story_for_content(n.get("content"), st, story, notebook=notebook)
        story.append(Spacer(1, 8))

    # page numbers footer via onPage callback
    def footer(canvas, _doc):
        if notebook:
            _notebook_page(canvas, _doc)
        canvas.saveState()
        canvas.setFont("Kal" if notebook and os.path.exists(KALAM_FONT) else ("Dev" if os.path.exists(DEV_FONT) else "Helvetica"), 8)
        canvas.setFillColor(colors.HexColor("#1d4ed8") if notebook else colors.grey)
        label = "ExamPath MP • Notebook • Page" if notebook else "ExamPath MP • Page"
        canvas.drawCentredString(A4[0]/2, 10*mm, f"{label} {canvas.getPageNumber()}")
        canvas.restoreState()

    doc.build(story, onFirstPage=footer, onLaterPages=footer)
    return buf.getvalue()
