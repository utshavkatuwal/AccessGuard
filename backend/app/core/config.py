"""Centralized application settings (pydantic-settings, environment-driven)."""

from __future__ import annotations

from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """All runtime configuration. Secrets come from the environment/.env only."""

    app_name: str = "AccessGuard API"
    environment: str = "development"

    # Database
    database_url: str = (
        "postgresql+psycopg://accessguard_user@localhost:5432/accessguard"
    )

    # Sessions & CSRF
    session_secret: str = "dev-only-change-me"  # reserved for future signed tokens
    session_cookie_name: str = "accessguard_session"
    csrf_cookie_name: str = "accessguard_csrf"
    session_ttl_days: int = 7
    cookie_secure: bool = False  # forced on automatically when serving over HTTPS

    # CORS / CSRF origin allowlist (comma-separated)
    allowed_origins: str = (
        "http://localhost:5173,http://127.0.0.1:5173,"
        "http://localhost:4173,http://127.0.0.1:4173"
    )

    # Rate limits (sliding window, in-memory — single process)
    login_rate_limit: int = 5
    register_rate_limit: int = 3
    rate_window_seconds: int = 60

    model_config = SettingsConfigDict(
        env_file=".env", env_file_encoding="utf-8", extra="ignore"
    )

    @property
    def origin_list(self) -> list[str]:
        return [o.strip() for o in self.allowed_origins.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
