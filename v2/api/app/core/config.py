from functools import lru_cache
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    environment: str = "development"
    database_url: str = ""
    jwt_secret: str = "kepo-v2-dev-secret-change-me"
    jwt_expire_days: int = 30
    saavn_api_url: str = "https://kepo-saavn-api.vercel.app/api"
    allowed_origins: str = "http://localhost:5173,https://wavemusic-six.vercel.app"
    supabase_url: str = ""
    supabase_publishable_key: str = ""
    supabase_service_role_key: str = ""
    supabase_sync_bucket: str = "kepo-sync"
    priority_user_ids: str = "bfb17c4e-f77d-4d5d-b290-0b2f7ad9a4f9"
    google_client_id: str = ""
    google_client_secret: str = ""
    enable_sync_module: bool = False

    @property
    def priority_uid_set(self) -> set[str]:
        return {u.strip().lower() for u in self.priority_user_ids.split(",") if u.strip()}

    @property
    def saavn_base(self) -> str:
        base = self.saavn_api_url.rstrip("/")
        # Avoid the US-hosted Render JioSaavn mirror where English/Western/K-Pop tracks are geo-blocked
        if "wave-music-api.onrender.com" in base:
            base = "https://kepo-saavn-api.vercel.app/api"
        if not base.endswith("/api"):
            base += "/api"
        return base

    @property
    def cors_origins(self) -> list[str]:
        return [o.strip() for o in self.allowed_origins.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
