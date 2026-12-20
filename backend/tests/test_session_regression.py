"""Session lifecycle regression tests.

These pin down the behaviour the "Session expired" bug report depends on:

* a login must establish a session that authenticates later requests,
* that session must survive a refresh (cookie-only restore),
* a genuinely missing / invalid / expired / revoked session must be a 401
  carrying the `session_expired` code the frontend keys on,
* and failures that are NOT session expiry — validation, CSRF, and a database
  outage — must never be reported as one (a 500 must stay a 500).
"""

from __future__ import annotations

from sqlalchemy import text

from tests.conftest import BrowserClient, create_project, login, register

SESSION_COOKIE = "accessguard_session"


def _error_code(response) -> str:
    body = response.json()
    return body.get("error", {}).get("code", "")


# ── Login establishes a session that authenticates requests ────────────────


def test_login_issues_cookie_and_authenticates_requests(client: BrowserClient):
    register(client)
    login(client)

    assert client.cookies.get(SESSION_COOKIE)

    me = client.get("/api/v1/auth/me")
    assert me.status_code == 200
    assert me.json()["user"]["username"] == "alice"

    # An authenticated workspace request succeeds with that same cookie.
    projects = client.get("/api/v1/projects")
    assert projects.status_code == 200
    assert projects.json() == {"items": [], "total": 0}

    # A state-changing request works too (session + CSRF both satisfied).
    created = create_project(client)
    assert created["name"] == "Demo Bank"


# ── Refresh / restoration ──────────────────────────────────────────────────


def test_session_restores_from_cookie_alone(client: BrowserClient):
    """A page reload replays only the cookie — no login re-post happens."""
    register(client)
    login(client)
    token = client.cookies.get(SESSION_COOKIE)
    csrf = client.cookies.get("accessguard_csrf")

    fresh = BrowserClient(client.app, base_url="http://localhost:5173")
    fresh.cookies.set(SESSION_COOKIE, token)
    fresh.cookies.set("accessguard_csrf", csrf)

    me = fresh.get("/api/v1/auth/me")
    assert me.status_code == 200
    assert me.json()["user"]["username"] == "alice"
    fresh.close()


# ── Genuinely unusable sessions are 401 `session_expired` ──────────────────


def test_missing_cookie_is_session_expired_not_server_error(client: BrowserClient):
    response = client.get("/api/v1/auth/me")
    assert response.status_code == 401
    assert _error_code(response) == "session_expired"


def test_missing_cookie_on_workspace_route_is_session_expired(client: BrowserClient):
    response = client.get("/api/v1/projects")
    assert response.status_code == 401
    assert _error_code(response) == "session_expired"


def test_invalid_cookie_is_session_expired(client: BrowserClient):
    register(client)
    login(client)
    client.cookies.set(SESSION_COOKIE, "not-a-real-session-token")

    response = client.get("/api/v1/auth/me")
    assert response.status_code == 401
    assert _error_code(response) == "session_expired"

    workspace = client.get("/api/v1/projects")
    assert workspace.status_code == 401
    assert _error_code(workspace) == "session_expired"


def test_expired_session_is_session_expired(client: BrowserClient, db):
    register(client)
    login(client)

    # Backdate the TTL without touching the raw token: the cookie is still
    # well-formed, only the server-side expiry has passed.
    db.execute(
        text("UPDATE sessions SET expires_at = now() - interval '1 day'")
    )
    db.commit()

    response = client.get("/api/v1/auth/me")
    assert response.status_code == 401
    assert _error_code(response) == "session_expired"

    workspace = client.get("/api/v1/projects")
    assert workspace.status_code == 401
    assert _error_code(workspace) == "session_expired"


def test_revoked_session_is_session_expired(client: BrowserClient):
    register(client)
    login(client)
    revoked_token = client.cookies.get(SESSION_COOKIE)

    logout = client.post("/api/v1/auth/logout")
    assert logout.status_code == 204
    # Logout clears the cookie in the browser…
    assert SESSION_COOKIE not in client.cookies

    # …but replaying the old token must still be refused server-side.
    client.cookies.set(SESSION_COOKIE, revoked_token)
    response = client.get("/api/v1/auth/me")
    assert response.status_code == 401
    assert _error_code(response) == "session_expired"


def test_logout_revokes_and_a_new_login_issues_a_fresh_session(client: BrowserClient):
    register(client)
    login(client)
    first = client.cookies.get(SESSION_COOKIE)

    assert client.post("/api/v1/auth/logout").status_code == 204

    login(client)
    second = client.cookies.get(SESSION_COOKIE)
    assert second and second != first

    # The revoked token never comes back to life.
    stale = BrowserClient(client.app, base_url="http://localhost:5173")
    stale.cookies.set(SESSION_COOKIE, first)
    assert stale.get("/api/v1/auth/me").status_code == 401
    stale.close()


# ── Failures that are NOT session expiry must never be labelled as one ─────


def test_validation_error_is_not_session_expired(client: BrowserClient):
    register(client)
    login(client)

    response = client.post("/api/v1/projects", json={"name": ""})
    assert response.status_code == 422
    assert _error_code(response) == "validation_error"
    assert response.status_code != 401


def test_csrf_failure_is_not_session_expired(client: BrowserClient):
    register(client)
    login(client)

    # Cookie present but the echoed header does not match it.
    response = client.post(
        "/api/v1/projects",
        json={"name": "Nope"},
        headers={"X-CSRF-Token": "mismatched-token"},
    )
    assert response.status_code == 403
    assert _error_code(response) == "csrf_failed"
    assert response.status_code != 401


def test_database_unavailable_is_500_not_session_expired(monkeypatch):
    """A database outage must surface as a server error, never as expiry.

    Otherwise a transient infrastructure failure would bounce every signed-in
    user to the login page and tell them their session had expired.
    """
    from app.main import app

    def _unavailable():
        raise RuntimeError("database unavailable")

    monkeypatch.setattr("app.core.database.SessionLocal", _unavailable)

    with BrowserClient(
        app, base_url="http://localhost:5173", raise_server_exceptions=False
    ) as broken:
        response = broken.get("/api/v1/auth/me")

    assert response.status_code == 500
    assert response.status_code != 401
    assert _error_code(response) == "internal_error"
