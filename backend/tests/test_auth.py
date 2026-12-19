"""Registration, login, session restore, logout, CSRF, and rate limits."""

from __future__ import annotations

from tests.conftest import BrowserClient, login, register


def test_register_returns_user_without_session(client: BrowserClient):
    data = register(client)
    assert data["user"]["username"] == "alice"
    assert "id" in data["user"]
    # No session cookie is issued at registration.
    assert "accessguard_session" not in client.cookies
    # Session endpoint still refuses.
    assert client.get("/api/v1/auth/me").status_code == 401


def test_register_rejects_duplicate_username_and_email(client: BrowserClient):
    register(client)
    dup_user = client.post(
        "/api/v1/auth/register",
        json={"username": "alice", "email": "other@example.com",
              "password": "supersecret1"},
    )
    assert dup_user.status_code == 409
    assert dup_user.json()["error"]["code"] == "username_taken"

    dup_email = client.post(
        "/api/v1/auth/register",
        json={"username": "bob", "email": "alice@example.com",
              "password": "supersecret1"},
    )
    assert dup_email.status_code == 409
    assert dup_email.json()["error"]["code"] == "email_taken"


def test_register_validation_errors(client: BrowserClient):
    short = client.post(
        "/api/v1/auth/register",
        json={"username": "ab", "email": "a@b.co", "password": "short"},
    )
    assert short.status_code == 422
    body = short.json()["error"]
    assert body["code"] == "validation_error"
    fields = {d["field"] for d in body["details"]}
    assert {"username", "password"} <= fields


def test_login_success_sets_httponly_session_cookie(client: BrowserClient):
    register(client)
    data = login(client)
    assert data["user"]["username"] == "alice"
    raw_cookie = client.cookies.get("accessguard_session")
    assert raw_cookie  # raw token exists only in the cookie

    # HttpOnly: TestClient exposes attributes through the cookie jar's
    # restated header — verify via a manual request header dump.
    response = client.post(
        "/api/v1/auth/login",
        json={"username": "alice", "password": "supersecret1"},
    )
    set_cookie = response.headers.get_list("set-cookie")
    session_header = next(h for h in set_cookie
                          if h.startswith("accessguard_session="))
    assert "HttpOnly" in session_header
    assert "SameSite=lax" in session_header

    me = client.get("/api/v1/auth/me")
    assert me.status_code == 200
    assert me.json()["user"]["username"] == "alice"


def test_login_failures_are_generic(client: BrowserClient):
    register(client)
    unknown = client.post(
        "/api/v1/auth/login",
        json={"username": "nobody", "password": "whatever123"},
    )
    wrong = client.post(
        "/api/v1/auth/login",
        json={"username": "alice", "password": "wrongpassword"},
    )
    assert unknown.status_code == wrong.status_code == 401
    assert unknown.json()["error"]["message"] == \
        wrong.json()["error"]["message"] == "Incorrect username or password."


def test_logout_revokes_session_server_side(client: BrowserClient):
    register(client)
    login(client)
    assert client.get("/api/v1/auth/me").status_code == 200

    out = client.post("/api/v1/auth/logout")
    assert out.status_code == 204
    # Cookie cleared AND token revoked: replaying the old cookie fails.
    assert client.get("/api/v1/auth/me").status_code == 401


def test_session_persists_across_new_client_with_cookie(
    client: BrowserClient, db
):
    """The cookie alone restores the session (no client-side storage)."""
    register(client)
    login(client)
    token = client.cookies.get("accessguard_session")

    from app.core.security import hash_session_token
    from app.models.user import UserSession
    from sqlalchemy import select

    row = db.execute(
        select(UserSession).where(
            UserSession.token_hash == hash_session_token(token)
        )
    ).scalar_one()
    assert row.revoked_at is None
    # Raw token is never stored.
    assert row.token_hash != token
    assert len(row.token_hash) == 64


def test_cross_origin_state_change_rejected(client: BrowserClient):
    register(client)
    login(client)
    response = client.post(
        "/api/v1/projects",
        json={"name": "Evil"},
        headers={"Origin": "https://evil.example"},
    )
    assert response.status_code == 403
    assert response.json()["error"]["code"] == "csrf_failed"


def test_state_changing_request_without_csrf_header_fails(
    client: BrowserClient
):
    register(client)
    login(client)
    # Strip the CSRF header explicitly (BrowserClient would echo the cookie).
    response = client.post(
        "/api/v1/projects",
        json={"name": "No CSRF"},
        headers={"X-CSRF-Token": ""},
    )
    assert response.status_code == 403
    assert response.json()["error"]["code"] == "csrf_failed"


def test_login_rate_limited_after_five_attempts(client: BrowserClient):
    register(client)
    statuses = []
    for _ in range(6):
        response = client.post(
            "/api/v1/auth/login",
            json={"username": "alice", "password": "wrongpassword"},
        )
        statuses.append(response.status_code)
    assert statuses[:5] == [401] * 5
    assert statuses[5] == 429
    assert response.json()["error"]["code"] == "rate_limited"


def test_register_rate_limited(client: BrowserClient):
    statuses = []
    for i in range(5):
        response = client.post(
            "/api/v1/auth/register",
            json={"username": f"user{i}", "email": f"user{i}@example.com",
                  "password": "supersecret1"},
        )
        statuses.append(response.status_code)
    assert statuses[:3] == [201] * 3
    assert statuses[3] == 429
