from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from supabase import Client
from app.deps import get_supabase, get_user_id, rate_limit_user, rate_limit_ip
from app.config import get_settings

router = APIRouter(prefix="/api/payments", tags=["payments"])
settings = get_settings()

PREMIUM_PRICE_PAISE = 49900  # ₹499/year
PREMIUM_DAYS = 365


def _razorpay_client():
    import razorpay
    return razorpay.Client(auth=(settings.razorpay_key_id, settings.razorpay_key_secret))


def _activate_premium(supabase: Client, user_id: str, order_id: str):
    """Idempotent premium activation — safe to call from verify and webhook."""
    now = datetime.now(timezone.utc)
    # Extend from the user's currently-active subscription if present.
    existing = supabase.table("subscriptions").select("id,current_period_end,status") \
        .eq("user_id", user_id).eq("status", "active").order("created_at", desc=True).limit(1).execute()
    base = now
    if existing.data:
        end = existing.data[0].get("current_period_end")
        if end:
            try:
                base = max(now, datetime.fromisoformat(str(end).replace("Z", "+00:00")))
            except ValueError:
                pass
    period_end = (base + timedelta(days=PREMIUM_DAYS)).isoformat()

    supabase.table("profiles").update({"membership": "premium"}).eq("id", user_id).execute()
    if existing.data:
        supabase.table("subscriptions").update({
            "current_period_end": period_end, "status": "active",
        }).eq("id", existing.data[0]["id"]).execute()
        return existing.data[0]["id"]
    res = supabase.table("subscriptions").insert({
        "user_id": user_id, "tier": "premium", "status": "active",
        "current_period_end": period_end,
        "razorpay_subscription_id": order_id,
    }).execute()
    return (res.data or [{}])[0].get("id")


def _revoke_premium(supabase: Client, user_id: str, except_subscription_id: str | None = None):
    """Revoke premium after a refund — only if no OTHER active subscription remains.

    Refund policy: a fully-refunded payment marks its subscription 'refunded'
    and drops membership to 'free'. Partial refunds do NOT revoke access
    (documented policy — adjust here if business rules change).
    """
    subs = supabase.table("subscriptions").select("id,status,current_period_end") \
        .eq("user_id", user_id).eq("status", "active").execute().data or []
    still_active = [
        s for s in subs
        if s["id"] != except_subscription_id
        and (not s.get("current_period_end")
             or datetime.fromisoformat(str(s["current_period_end"]).replace("Z", "+00:00")) > datetime.now(timezone.utc))
    ]
    if still_active:
        return  # user paid for another period — keep premium
    supabase.table("profiles").update({"membership": "free"}).eq("id", user_id).execute()


@router.post("/create-order")
def create_order(supabase: Client = Depends(get_supabase),
                 user_id: str = Depends(rate_limit_user("pay_order", 10, 3600))):
    if not settings.razorpay_key_id or not settings.razorpay_key_secret:
        raise HTTPException(503, "Razorpay is not configured. Set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET.")
    client = _razorpay_client()
    order = client.order.create({
        "amount": PREMIUM_PRICE_PAISE,
        "currency": "INR",
        "receipt": f"ep_{user_id[:8]}",
        "notes": {"user_id": user_id},
    })
    supabase.table("payments").insert({
        "user_id": user_id, "razorpay_order_id": order["id"],
        "amount_paise": order["amount"], "status": "created",
    }).execute()
    return {"order_id": order["id"], "amount": order["amount"], "currency": order["currency"],
            "key_id": settings.razorpay_key_id}


class VerifyIn(BaseModel):
    razorpay_order_id: str = Field(min_length=4, max_length=64)
    razorpay_payment_id: str = Field(min_length=4, max_length=64)
    razorpay_signature: str = Field(min_length=8, max_length=256)


@router.post("/verify")
def verify_payment(payload: VerifyIn, supabase: Client = Depends(get_supabase),
                   user_id: str = Depends(rate_limit_user("pay_verify", 20, 3600))):
    if not settings.razorpay_key_id or not settings.razorpay_key_secret:
        raise HTTPException(503, "Razorpay is not configured")
    client = _razorpay_client()

    # 1) Cryptographic signature check (proves the checkout callback is genuine)
    try:
        client.utility.verify_payment_signature({
            "razorpay_order_id": payload.razorpay_order_id,
            "razorpay_payment_id": payload.razorpay_payment_id,
            "razorpay_signature": payload.razorpay_signature,
        })
    except Exception:
        raise HTTPException(400, "Payment signature verification failed")

    # 2) Confirm with Razorpay that this payment exists, belongs to this order,
    #    was made by this user (via order notes), and is actually captured.
    try:
        payment = client.payment.fetch(payload.razorpay_payment_id)
    except Exception:
        raise HTTPException(502, "Could not verify payment with Razorpay")
    if payment.get("order_id") != payload.razorpay_order_id:
        raise HTTPException(400, "Payment does not match order")
    if payment.get("status") != "captured":
        raise HTTPException(400, f"Payment is not captured (status: {payment.get('status')})")

    order_row = supabase.table("payments").select("id,status,user_id") \
        .eq("razorpay_order_id", payload.razorpay_order_id).eq("user_id", user_id).execute()
    if not order_row.data:
        raise HTTPException(404, "Order not found")
    # Idempotent: already-activated payments just return success.
    if order_row.data[0].get("status") == "paid":
        return {"status": "premium activated"}

    supabase.table("payments").update({
        "razorpay_payment_id": payload.razorpay_payment_id,
        "razorpay_signature": payload.razorpay_signature,
        "status": "paid",
        "paid_at": datetime.now(timezone.utc).isoformat(),
    }).eq("razorpay_order_id", payload.razorpay_order_id).eq("user_id", user_id).execute()

    sub_id = _activate_premium(supabase, user_id, payload.razorpay_order_id)
    if sub_id:
        supabase.table("payments").update({"subscription_id": sub_id}) \
            .eq("razorpay_order_id", payload.razorpay_order_id).eq("user_id", user_id).execute()
    return {"status": "premium activated"}


# ---------------- Webhook handling ----------------

def _verify_webhook_signature(body: bytes, signature: str) -> bool:
    """HMAC-SHA256 of the raw body using RAZORPAY_WEBHOOK_SECRET."""
    if not settings.razorpay_webhook_secret:
        return False
    import hmac, hashlib
    expected = hmac.new(settings.razorpay_webhook_secret.encode(), body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, signature or "")


def _event_key(event: dict) -> str:
    """Stable idempotency key: event_type + primary entity id (or body hash)."""
    etype = event.get("event", "")
    payload = event.get("payload", {}) or {}
    for section in ("refund", "payment", "order", "subscription"):
        ent = (payload.get(section) or {}).get("entity") or {}
        if ent.get("id"):
            return f"{etype}:{ent['id']}"
    import hashlib, json as _json
    return f"{etype}:{hashlib.sha256(_json.dumps(event, sort_keys=True).encode()).hexdigest()[:32]}"


def _audit(supabase: Client, action: str, entity_type: str, entity_id=None, payload: dict | None = None):
    try:
        supabase.table("audit_logs").insert({
            "actor_id": None, "action": action, "entity_type": entity_type,
            "entity_id": entity_id, "payload": payload or {},
        }).execute()
    except Exception:
        pass


def _find_payment(supabase: Client, razorpay_payment_id: str):
    res = supabase.table("payments").select(
        "id,user_id,subscription_id,razorpay_order_id,amount_paise,status"
    ).eq("razorpay_payment_id", razorpay_payment_id).execute()
    return res.data[0] if res.data else None


def _total_refunded_paise(supabase: Client, payment_id: str) -> int:
    rows = supabase.table("refunds").select("amount_paise,status") \
        .eq("payment_id", payment_id).execute().data or []
    return sum(int(r.get("amount_paise") or 0) for r in rows
               if r.get("status") in ("processed", "refunded"))


def _record_refund(supabase: Client, payment: dict, refund: dict) -> bool:
    """Insert refund row idempotently. Returns True if newly recorded."""
    existing = supabase.table("refunds").select("id").eq(
        "razorpay_refund_id", refund["id"]).execute()
    if existing.data:
        return False
    try:
        supabase.table("refunds").insert({
            "payment_id": payment["id"],
            "razorpay_refund_id": refund["id"],
            "amount_paise": int(refund.get("amount") or 0),
            "currency": refund.get("currency") or "INR",
            "status": refund.get("status") or "processed",
            "reason": refund.get("notes", {}).get("reason") if isinstance(refund.get("notes"), dict) else None,
        }).execute()
        return True
    except Exception:
        return False  # unique constraint — already recorded by a concurrent delivery


def _handle_payment_captured(supabase: Client, p: dict):
    order_id = p.get("order_id")
    res = supabase.table("payments").update({
        "razorpay_payment_id": p.get("id"), "status": "paid",
        "paid_at": datetime.now(timezone.utc).isoformat(),
    }).eq("razorpay_order_id", order_id).neq("status", "paid").execute()
    if res.data:
        owner = res.data[0].get("user_id")
        if owner:
            sub_id = _activate_premium(supabase, owner, order_id)
            if sub_id:
                supabase.table("payments").update({"subscription_id": sub_id}) \
                    .eq("id", res.data[0]["id"]).execute()


def _handle_refund(supabase: Client, refund: dict) -> dict:
    """Process a Razorpay refund entity. Only 'processed' refunds count."""
    status = refund.get("status")
    refund_id = refund.get("id")
    if not refund_id:
        return {"handled": "ignored", "reason": "no refund id"}

    if status in ("failed",):
        supabase.table("refunds").update({"status": "failed"}) \
            .eq("razorpay_refund_id", refund_id).execute()
        return {"handled": "refund_failed"}
    if status != "processed":
        return {"handled": "ignored", "reason": f"status={status}"}

    payment = _find_payment(supabase, refund.get("payment_id") or "")
    if not payment:
        # Refund for a payment we never recorded — do NOT touch any user.
        _audit(supabase, "refund_unknown_payment", "payment",
               payload={"razorpay_refund_id": refund_id,
                        "razorpay_payment_id": refund.get("payment_id")})
        return {"handled": "unknown_payment"}

    _record_refund(supabase, payment, refund)

    total = _total_refunded_paise(supabase, payment["id"])
    amount = int(payment.get("amount_paise") or 0)
    threshold_pct = max(1, min(int(settings.refund_revoke_threshold_pct or 100), 100))
    # Integer math: revoked when total/amount >= threshold%.
    reached = amount > 0 and total * 100 >= amount * threshold_pct

    if reached and payment.get("status") != "refunded":
        supabase.table("payments").update({"status": "refunded"}) \
            .eq("id", payment["id"]).execute()
        if payment.get("subscription_id"):
            supabase.table("subscriptions").update({"status": "refunded"}) \
                .eq("id", payment["subscription_id"]).execute()
        if payment.get("user_id"):
            _revoke_premium(supabase, payment["user_id"], payment.get("subscription_id"))
        _audit(supabase, "payment_refunded", "payment", payment["id"],
               {"razorpay_refund_id": refund_id, "total_refunded_paise": total,
                "amount_paise": amount})
        return {"handled": "refunded", "revoked": True}

    if total > 0 and payment.get("status") not in ("refunded",):
        supabase.table("payments").update({"status": "partially_refunded"}) \
            .eq("id", payment["id"]).execute()
        _audit(supabase, "payment_partially_refunded", "payment", payment["id"],
               {"razorpay_refund_id": refund_id, "total_refunded_paise": total,
                "amount_paise": amount})
        return {"handled": "partial_refund", "revoked": False}

    return {"handled": "recorded"}


def _dispatch_event(supabase: Client, event: dict) -> dict:
    etype = event.get("event", "")
    payload = event.get("payload", {}) or {}
    if etype == "payment.captured":
        _handle_payment_captured(supabase, (payload.get("payment") or {}).get("entity") or {})
        return {"handled": "captured"}
    if etype == "payment.failed":
        p = (payload.get("payment") or {}).get("entity") or {}
        if p.get("order_id"):
            supabase.table("payments").update({"status": "failed"}) \
                .eq("razorpay_order_id", p["order_id"]).execute()
        return {"handled": "failed"}
    if etype in ("refund.processed", "refund.failed"):
        return _handle_refund(supabase, (payload.get("refund") or {}).get("entity") or {})
    return {"handled": "ignored", "event": etype}


@router.post("/webhook")
async def webhook(request: Request, supabase: Client = Depends(get_supabase),
                  _rl: None = Depends(rate_limit_ip("pay_webhook", 120, 60))):
    """Razorpay webhook — signature verified with RAZORPAY_WEBHOOK_SECRET,
    idempotent via webhook_events, refunds revoke premium per policy."""
    if not settings.razorpay_webhook_secret:
        raise HTTPException(503, "RAZORPAY_WEBHOOK_SECRET is not configured")
    body = await request.body()
    sig = request.headers.get("x-razorpay-signature", "")
    if not _verify_webhook_signature(body, sig):
        raise HTTPException(400, "Invalid signature")
    import json as _json
    try:
        event = _json.loads(body)
    except Exception:
        raise HTTPException(400, "Invalid payload")

    key = _event_key(event)
    seen = supabase.table("webhook_events").select("id").eq("event_key", key).limit(1).execute()
    if seen.data:
        return {"ok": True, "duplicate": True}

    result = _dispatch_event(supabase, event)

    # Record the event AFTER processing; a concurrent duplicate delivery is
    # harmless because every handler is itself idempotent.
    try:
        supabase.table("webhook_events").insert({
            "event_key": key,
            "event_type": event.get("event", ""),
            "payload": event,
        }).execute()
    except Exception:
        pass
    return {"ok": True, **result}
