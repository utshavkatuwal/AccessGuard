"""Pytest fixtures: isolated accessguard_test database + API client helpers.

DATABASE_URL is pointed at the test database BEFORE any app import, so the
engine, settings, and migrations all target `accessguard_test` — never the
development database.
"""

from __future__ import annotations

import os
import pathlib
import re
import subprocess
import sys

import pytest

BACKEND_DIR = pathlib.Path(__file__).resolve().parent.parent
TEST_DB_NAME = "accessguard_test"


def _dev_database_url() -> str:
    env_path = BACKEND_DIR / ".env"
    if env_path.exists():
        for line in env_path.read_text().splitlines():
            if line.startswith("DATABASE_URL="):
                return line.split("=", 1)[1].strip()
    return os.environ.get("DATABASE_URL", "")


def _ensure_test_database() -> str:
    """Create accessguard_test (owner = app role) and return its URL."""
    dev_url = _dev_database_url()
    match = re.match(
        r"^([a-z+]+://[^:]+):([^@]+)@([^:/]+):(\d+)/(.+)$", dev_url
    )
    if not match:
        pytest.exit(
            "backend/.env with a valid DATABASE_URL is required for tests. "
            "Run: uv run scripts/dev_db.py init"
        )
    scheme_user, password, host, port, _dev_db = match.groups()
    user = scheme_user.split("://", 1)[1]

    import psycopg

    with psycopg.connect(
        host=host, port=int(port), dbname="postgres",
        user=user, password=password,
        autocommit=True,
    ) as conn:
        exists = conn.execute(
            "SELECT 1 FROM pg_database WHERE datname = %s", (TEST_DB_NAME,)
        ).fetchone()
        if not exists:
            conn.execute(f'CREATE DATABASE "{TEST_DB_NAME}"')
    return f"{user}:{password}@{host}:{port}/{TEST_DB_NAME}"


# Point the app at the test database before anything imports app.core.
TEST_DATABASE_URL = "postgresql+psycopg://" + _ensure_test_database()
os.environ["DATABASE_URL"] = TEST_DATABASE_URL
os.environ["ENVIRONMENT"] = "test"
# Phase 4: target-app credential encryption must be available in tests.
# Test-only key — never a production value; production refuses to store
# credentials when CREDENTIALS_ENCRYPTION_KEY is unset.
os.environ.setdefault(
    "CREDENTIALS_ENCRYPTION_KEY",
    "test-only-fernet-key-accessguard-not-for-production",
)

# Apply migrations to the test database (fresh schema each CI run is fine;
# alembic is idempotent).
subprocess.run(
    [sys.executable, "-m", "alembic", "upgrade", "head"],
    cwd=BACKEND_DIR, check=True,
    env={**os.environ, "DATABASE_URL": TEST_DATABASE_URL},
    capture_output=True,
)

from fastapi.testclient import TestClient  # noqa: E402

from app.core import rate_limit  # noqa: E402
from app.core.database import Base, SessionLocal  # noqa: E402
from app.main import app  # noqa: E402

ALLOWED_ORIGIN = "http://localhost:5173"


class BrowserClient(TestClient):
    """TestClient that behaves like the frontend's credentialed fetch:
    sends the allowed Origin on every request and echoes the CSRF cookie
    in the X-CSRF-Token header for state-changing methods.
    """

    def request(self, method, url, **kwargs):  # noqa: A003
        headers = dict(kwargs.pop("headers", {}) or {})
        headers.setdefault("Origin", ALLOWED_ORIGIN)
        if method.upper() in {"POST", "PUT", "PATCH", "DELETE"}:
            csrf = self.cookies.get("accessguard_csrf")
            if csrf:
                headers.setdefault("X-CSRF-Token", csrf)
        return super().request(method, url, headers=headers, **kwargs)


@pytest.fixture()
def db():
    session = SessionLocal()
    try:
        yield session
    finally:
        session.close()


@pytest.fixture()
def client():
    rate_limit.reset()
    with BrowserClient(app, base_url="http://localhost:5173") as c:
        yield c
    rate_limit.reset()


@pytest.fixture(autouse=True)
def clean_tables(db):
    """Truncate all tables before every test (schema comes from alembic)."""
    db.rollback()
    from sqlalchemy import text

    tables = ", ".join(
        f'"{t.name}"' for t in reversed(Base.metadata.sorted_tables)
    )
    db.execute(text(f"TRUNCATE {tables} RESTART IDENTITY CASCADE"))
    db.commit()
    yield


def register(client: BrowserClient, username: str = "alice",
             email: str = "alice@example.com",
             password: str = "supersecret1") -> dict:
    response = client.post(
        "/api/v1/auth/register",
        json={"username": username, "email": email, "password": password},
    )
    assert response.status_code == 201, response.text
    return response.json()


def login(client: BrowserClient, username: str = "alice",
          password: str = "supersecret1") -> dict:
    response = client.post(
        "/api/v1/auth/login",
        json={"username": username, "password": password},
    )
    assert response.status_code == 200, response.text
    return response.json()


def create_project(client: BrowserClient, name: str = "Demo Bank",
                   **extra) -> dict:
    payload = {
        "name": name,
        "description": "test project",
        "targetUrl": "https://demo.invalid",
        "environment": "Sandbox",
        "scopeSummary": "auth flows",
        **extra,
    }
    response = client.post("/api/v1/projects", json=payload)
    assert response.status_code == 201, response.text
    return response.json()
