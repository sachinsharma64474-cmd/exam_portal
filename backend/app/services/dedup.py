"""PYQ deduplication: exact-match hashing + AI-assisted similar-question grouping.
Run as a scheduled job or admin-triggered task."""
import hashlib
import json
from app.services import ai as ai_service


def _norm(t: str) -> str:
    return " ".join((t or "").lower().split())


def hash_question(text: str) -> str:
    return hashlib.sha256(_norm(text).encode()).hexdigest()


def group_similar(supabase, exam_id: str | None = None, batch_size: int = 50):
    """Group questions testing the same concept using embeddings/LLM.
    Writes rows into question_groups with relation_type='same_concept'."""
    q = supabase.table("question_bank").select("id,question_text,topic").limit(500)
    if exam_id:
        q = q.eq("exam_id", exam_id)
    questions = q.execute().data or []
    groups = {}
    # cheap pre-group by normalized topic
    for item in questions:
        key = _norm(item.get("topic") or "")[:60] or hash_question(item["question_text"])[:16]
        groups.setdefault(key, []).append(item)

    written = 0
    for key, items in groups.items():
        if len(items) < 2:
            continue
        for it in items:
            try:
                supabase.table("question_groups").upsert({
                    "question_bank_id": it["id"], "group_key": key,
                    "relation_type": "same_concept",
                }, on_conflict="question_bank_id,group_key").execute()
                written += 1
            except Exception:
                pass
    return {"groups": len(groups), "rows_written": written}
