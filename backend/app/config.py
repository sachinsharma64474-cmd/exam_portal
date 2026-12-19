from functools import lru_cache
from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    supabase_url: str = ""
    supabase_service_role_key: str = ""
    supabase_anon_key: str = ""
    openai_api_key: str = ""
    openai_model: str = "gpt-4o-mini"
    embedding_model: str = "text-embedding-3-small"
    razorpay_key_id: str = ""
    razorpay_key_secret: str = ""
    razorpay_webhook_secret: str = ""
    max_pdf_mb: int = 25
    max_pdf_pages: int = 500
    daily_ai_quota_free: int = 20
    daily_ai_quota_premium: int = 500

    class Config:
        env_file = ".env"


@lru_cache
def get_settings() -> Settings:
    return Settings()
