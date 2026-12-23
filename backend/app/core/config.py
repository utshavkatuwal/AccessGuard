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

    # ── Phase 4 — credential encryption ──────────────────────────────
    # Fernet key for target-app credential payloads (URL-safe base64 of
    # 32 bytes). When unset, credential configuration is refused with 503
    # — there is deliberately no plaintext fallback.
    credentials_encryption_key: str = ""

    # ── Phase 4 — local-target exception (operator half) ─────────────
    # Exact "host:port" entries, comma separated, that may resolve to a
    # private/loopback address when the target itself is flagged
    # local_target_approved. Empty = no local targets, ever.
    local_target_allowlist: str = ""

    # ── Phase 4 — execution limits (bounded, conservative) ───────────
    bac_max_concurrency: int = 4
    bac_connect_timeout_seconds: float = 5.0
    bac_read_timeout_seconds: float = 10.0
    bac_max_response_bytes: int = 1_048_576  # 1 MiB excerpt cap
    bac_max_executions_per_run: int = 500
    bac_max_redirects: int = 0  # redirects are recorded, never followed
    bac_worker_poll_seconds: float = 2.0

    # ── Phase 5 — reporting ──────────────────────────────────────────
    # Artifact directory (relative paths resolve against the backend
    # working directory). NEVER a static/web-served path: downloads only
    # go through the owner-checked API endpoint.
    report_storage_dir: str = "data/reports"
    # Hard selection caps keep generation time and export size bounded.
    report_max_findings: int = 500
    report_max_runs: int = 25

    model_config = SettingsConfigDict(
        env_file=".env", env_file_encoding="utf-8", extra="ignore"
    )

    @property
    def origin_list(self) -> list[str]:
        return [o.strip() for o in self.allowed_origins.split(",") if o.strip()]

    @property
    def local_target_allowlist_entries(self) -> set[str]:
        return {
            e.strip().lower()
            for e in self.local_target_allowlist.split(",")
            if e.strip()
        }

    @property
    def report_storage_path(self):
        """Absolute directory for report artifacts (created on demand)."""
        from pathlib import Path

        path = Path(self.report_storage_dir)
        if not path.is_absolute():
            path = Path.cwd() / path
        return path


@lru_cache
def get_settings() -> Settings:
    return Settings()
