from functools import lru_cache
from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    supabase_url: str = ""
    supabase_service_role_key: str = ""
    supabase_anon_key: str = ""
    supabase_db_password: str = ""  # used only for direct-DB migration scripts
    # Direct PostgreSQL connection (Supabase pooler). Optional — the app works
    # without it via PostgREST; this is for scripts/migrations needing SQL.
    database_url: str = ""  # full DSN wins if set, e.g. postgresql://user:pass@host:6543/postgres
    pg_host: str = ""
    pg_port: int = 6543
    pg_user: str = ""
    pg_password: str = ""
    pg_database: str = "postgres"
    pg_sslmode: str = "require"
    openai_api_key: str = ""
    openai_model: str = "gpt-4o-mini"
    embedding_model: str = "text-embedding-3-small"
    gemini_api_key: str = ""
    gemini_model: str = "gemini-2.5-flash"
    # Chat-completion provider chain: primary first, optional fallback.
    ai_primary_provider: str = "openai"  # "openai" | "gemini"
    ai_fallback_enabled: bool = True
    ai_request_timeout: int = 120  # seconds per provider attempt
    ai_max_retries: int = 2
    # Comma-separated memberships allowed to use Smart Notes generation.
    smart_notes_allowed_memberships: str = "premium"
    razorpay_key_id: str = ""
    razorpay_key_secret: str = ""
    razorpay_webhook_secret: str = ""
    max_pdf_mb: int = 25
    max_pdf_pages: int = 500
    daily_ai_quota_free: int = 20
    daily_ai_quota_premium: int = 500
    # Comma-separated extra frontend origins (e.g. production domain).
    cors_origins: str = ""
    frontend_url: str = "http://localhost:3000"
    # Refund policy: revoke premium when cumulative refunded amount reaches
    # this percentage of the original payment (100 = full refund only).
    refund_revoke_threshold_pct: int = 100

    class Config:
        env_file = ".env"


@lru_cache
def get_settings() -> Settings:
    return Settings()
