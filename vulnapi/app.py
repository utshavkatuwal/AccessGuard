"""DELIBERATELY VULNERABLE TEST API — for AccessGuard's integration tests.

This application exists ONLY to be assessed by AccessGuard in local
development and CI. It contains real authorization defects on purpose
and must never be deployed anywhere that matters.

Accounts (synthetic):        alice (user)  bob (user)  admin (admin)
Tokens (static, test-only):  tok-alice     tok-bob     tok-admin

Vulnerable on purpose:
  GET  /api/users/{user_id}   any authenticated user reads any user (BOLA)
  PUT  /api/users/{user_id}   any authenticated user modifies any user

Enforced correctly (must NOT be flagged):
  GET  /api/orders/{order_id} owner or admin only (403 otherwise)
  GET  /api/admin/stats       admin role only (403 otherwise)
  DELETE /api/orders/{id}     admin only — and never probed at all

Other purposes:
  POST /api/echo              auth required (missing-auth probe target)
  GET  /api/public/health     anonymous allowed (no auth expected)
  GET  /api/redirect          302 off-host (redirects must not be followed)
  GET  /api/_request_log      every request this server received, for
                              test assertions (methods/paths only)

Run:  uvicorn app:app --port 9000   (from this directory)
"""

from __future__ import annotations

import threading
from typing import Any

from fastapi import FastAPI, Request, Response

app = FastAPI(title="AccessGuard Vulnerable Fixture", docs_url=None,
              redoc_url=None, openapi_url="/openapi.json")

# ── Synthetic data ───────────────────────────────────────────────────────

USERS: dict[int, dict[str, Any]] = {
    1: {"id": 1, "username": "alice", "email": "alice@example.test",
        "role": "user", "ssn": "111-22-3333", "balance": 1200.50,
        "profile_edits": 0},
    2: {"id": 2, "username": "bob", "email": "bob@example.test",
        "role": "user", "ssn": "444-55-6666", "balance": 840.00,
        "profile_edits": 0},
    3: {"id": 3, "username": "admin", "email": "admin@example.test",
        "role": "admin", "ssn": "777-88-9999", "balance": 0.00,
        "profile_edits": 0},
}

ORDERS: dict[int, dict[str, Any]] = {
    100: {"id": 100, "owner_id": 2, "item": "widget", "total": 42.00},
    101: {"id": 101, "owner_id": 1, "item": "gadget", "total": 17.25},
}

TOKENS: dict[str, int] = {
    "tok-alice": 1,
    "tok-bob": 2,
    "tok-admin": 3,
}

# Every request received, for test assertions (method + path only).
REQUEST_LOG: list[tuple[str, str]] = []
_LOG_LOCK = threading.Lock()


def _log(method: str, path: str) -> None:
    with _LOG_LOCK:
        REQUEST_LOG.append((method, path))


@app.middleware("http")
async def record_request(request: Request, call_next):
    _log(request.method, request.url.path)
    return await call_next(request)


def _caller(request: Request) -> dict[str, Any] | None:
    """Resolve a Bearer token to its user, or None (unauthenticated)."""
    auth = request.headers.get("authorization", "")
    if not auth.lower().startswith("bearer "):
        return None
    user_id = TOKENS.get(auth[7:].strip())
    if user_id is None:
        return None
    return USERS[user_id]


def _require_auth(request: Request) -> Response | dict[str, Any]:
    """401 Response when unauthenticated, else the user dict."""
    user = _caller(request)
    if user is None:
        return Response(
            content='{"error":"authentication_required"}',
            status_code=401, media_type="application/json",
        )
    return user


async def _json_body(request: Request) -> dict[str, Any]:
    try:
        value = await request.json()
        return value if isinstance(value, dict) else {}
    except Exception:
        return {}


# ── Auth ─────────────────────────────────────────────────────────────────


@app.post("/api/login")
async def login(request: Request) -> Response:
    body = await _json_body(request)
    username = str(body.get("username", ""))
    for token, user_id in TOKENS.items():
        if USERS[user_id]["username"] == username:
            return Response(
                content=f'{{"token":"{token}"}}',
                status_code=200, media_type="application/json",
            )
    return Response(content='{"error":"bad_credentials"}',
                    status_code=401, media_type="application/json")


# ── VULNERABLE: object-level authorization missing (BOLA / IDOR) ────────


@app.get("/api/users/{user_id}")
async def get_user(user_id: int, request: Request):
    auth = _require_auth(request)
    if isinstance(auth, Response):
        return auth
    # DEFECT: no ownership check — any authenticated user may read anyone.
    user = USERS.get(user_id)
    if user is None:
        return Response(content='{"error":"not_found"}', status_code=404,
                        media_type="application/json")
    return user


@app.put("/api/users/{user_id}")
async def put_user(user_id: int, request: Request):
    auth = _require_auth(request)
    if isinstance(auth, Response):
        return auth
    # DEFECT: no ownership check — any authenticated user may modify anyone.
    user = USERS.get(user_id)
    if user is None:
        return Response(content='{"error":"not_found"}', status_code=404,
                        media_type="application/json")
    body = await _json_body(request)
    if "display_name" in body:
        user["display_name"] = body["display_name"]
    user["profile_edits"] = int(user.get("profile_edits", 0)) + 1
    return user


# ── ENFORCED: owner-or-admin object authorization ────────────────────────


@app.get("/api/orders/{order_id}")
async def get_order(order_id: int, request: Request):
    auth = _require_auth(request)
    if isinstance(auth, Response):
        return auth
    order = ORDERS.get(order_id)
    if order is None:
        return Response(content='{"error":"not_found"}', status_code=404,
                        media_type="application/json")
    # Correct: only the owner or an admin may read the order.
    if auth["id"] != order["owner_id"] and auth["role"] != "admin":
        return Response(content='{"error":"forbidden"}', status_code=403,
                        media_type="application/json")
    return order


@app.delete("/api/orders/{order_id}")
async def delete_order(order_id: int, request: Request):
    auth = _require_auth(request)
    if isinstance(auth, Response):
        return auth
    # Correct: admin only. AccessGuard must NEVER send this request.
    if auth["role"] != "admin":
        return Response(content='{"error":"forbidden"}', status_code=403,
                        media_type="application/json")
    if order_id in ORDERS:
        del ORDERS[order_id]
    return Response(content='{"deleted":true}', status_code=200,
                    media_type="application/json")


# ── ENFORCED: function-level (vertical) authorization ────────────────────


@app.get("/api/admin/stats")
async def admin_stats(request: Request):
    auth = _require_auth(request)
    if isinstance(auth, Response):
        return auth
    # Correct: admin role required.
    if auth["role"] != "admin":
        return Response(content='{"error":"forbidden"}', status_code=403,
                        media_type="application/json")
    return {"users": len(USERS), "orders": len(ORDERS)}


# ── Missing-auth probe targets ───────────────────────────────────────────


@app.post("/api/echo")
async def echo(request: Request):
    auth = _require_auth(request)
    if isinstance(auth, Response):
        return auth
    body = await _json_body(request)
    return {"echo": body, "by": auth["username"]}


@app.get("/api/public/health")
async def public_health():
    return {"status": "ok"}


@app.get("/api/redirect")
async def redirect_offsite():
    """302 off-host: AccessGuard must record it, never follow it."""
    return Response(status_code=302,
                    headers={"location": "https://evil.invalid/steal"})


# ── Test fixture introspection ───────────────────────────────────────────


@app.get("/api/_request_log")
async def request_log():
    with _LOG_LOCK:
        return {"requests": [{"method": m, "path": p}
                             for m, p in REQUEST_LOG]}


@app.post("/api/_reset")
async def reset():
    """Clear the request log and restore mutable fixture state."""
    reset_state()
    return {"ok": True}


def reset_state() -> None:
    """Restore mutable fixture state between tests."""
    USERS[1]["profile_edits"] = 0
    USERS[2]["profile_edits"] = 0
    USERS[3]["profile_edits"] = 0
    USERS[1].pop("display_name", None)
    USERS[2].pop("display_name", None)
    USERS[3].pop("display_name", None)
    ORDERS[100] = {"id": 100, "owner_id": 2, "item": "widget", "total": 42.00}
    ORDERS[101] = {"id": 101, "owner_id": 1, "item": "gadget", "total": 17.25}
    with _LOG_LOCK:
        REQUEST_LOG.clear()
