from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel
from supabase import Client
from app.deps import get_supabase, get_user_id
from app.config import get_settings

router = APIRouter(prefix="/api/payments", tags=["payments"])
settings = get_settings()


@router.post("/create-order")
def create_order(supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    if not settings.razorpay_key_id:
        raise HTTPException(503, "Razorpay is not configured. Set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET.")
    import razorpay
    client = razorpay.Client(auth=(settings.razorpay_key_id, settings.razorpay_key_secret))
    order = client.order.create({
        "amount": 49900,  # ₹499/year in paise — adjust pricing as needed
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
    razorpay_order_id: str
    razorpay_payment_id: str
    razorpay_signature: str


@router.post("/verify")
def verify_payment(payload: VerifyIn, supabase: Client = Depends(get_supabase), user_id: str = Depends(get_user_id)):
    import razorpay
    client = razorpay.Client(auth=(settings.razorpay_key_id, settings.razorpay_key_secret))
    try:
        client.utility.verify_payment_signature({
            "razorpay_order_id": payload.razorpay_order_id,
            "razorpay_payment_id": payload.razorpay_payment_id,
            "razorpay_signature": payload.razorpay_signature,
        })
    except Exception:
        raise HTTPException(400, "Payment signature verification failed")

    supabase.table("payments").update({
        "razorpay_payment_id": payload.razorpay_payment_id, "status": "paid",
    }).eq("razorpay_order_id", payload.razorpay_order_id).eq("user_id", user_id).execute()

    # Activate premium for 1 year
    supabase.table("profiles").update({"membership": "premium"}).eq("id", user_id).execute()
    supabase.table("subscriptions").insert({
        "user_id": user_id, "tier": "premium", "status": "active",
        "razorpay_subscription_id": payload.razorpay_order_id,
    }).execute()
    return {"status": "premium activated"}


@router.post("/webhook")
async def webhook(request: Request, supabase: Client = Depends(get_supabase)):
    """Razorpay webhook — configure in Razorpay dashboard."""
    if not settings.razorpay_key_secret:
        raise HTTPException(503, "Webhook secret not configured")
    body = await request.body()
    sig = request.headers.get("x-razorpay-signature", "")
    import hmac, hashlib
    expected = hmac.new(settings.razorpay_key_secret.encode(), body, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected, sig):
        raise HTTPException(400, "Invalid signature")
    import json as _json
    event = _json.loads(body)
    if event.get("event") == "payment.captured":
        p = event["payload"]["payment"]["entity"]
        supabase.table("payments").update({"status": "paid"}) \
            .eq("razorpay_payment_id", p["id"]).execute()
    return {"ok": True}
