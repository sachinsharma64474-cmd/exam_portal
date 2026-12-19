from supabase import create_client, Client
from fastapi import Depends, HTTPException, Header
from app.config import get_settings

settings = get_settings()


def get_supabase() -> Client:
    if not settings.supabase_url or not settings.supabase_service_role_key:
        raise HTTPException(500, "Supabase is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.")
    return create_client(settings.supabase_url, settings.supabase_service_role_key)


def get_user_id(authorization: str = Header(default="")) -> str:
    """Extract user id from 'Bearer <supabase access token>'."""
    if not authorization.startswith("Bearer "):
        raise HTTPException(401, "Missing bearer token")
    token = authorization.removeprefix("Bearer ").strip()
    # Verify via supabase auth
    try:
        from supabase import create_client
        client = create_client(settings.supabase_url, settings.supabase_anon_key)
        res = client.auth.get_user(token)
        if not res or not res.user:
            raise HTTPException(401, "Invalid token")
        return res.user.id
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(401, "Invalid token")


def get_membership(supabase: Client, user_id: str) -> str:
    res = supabase.table("profiles").select("membership").eq("id", user_id).single().execute()
    return res.data.get("membership", "free") if res.data else "free"


def check_ai_quota(supabase: Client, user_id: str) -> None:
    membership = get_membership(supabase, user_id)
    limit = settings.daily_ai_quota_premium if membership == "premium" else settings.daily_ai_quota_free
    from datetime import datetime, timedelta, timezone
    since = (datetime.now(timezone.utc) - timedelta(days=1)).isoformat()
    res = supabase.table("ai_usage_logs").select("id", count="exact") \
        .eq("user_id", user_id).gte("created_at", since).execute()
    if res.count and res.count >= limit:
        raise HTTPException(429, "Daily AI usage limit reached. Upgrade to Premium for higher limits.")
