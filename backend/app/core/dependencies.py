"""FastAPI dependencies: DB session, current user, rate limiting."""

from __future__ import annotations

import uuid
from collections.abc import Iterator
from typing import Annotated

from fastapi import Depends, Request
from sqlalchemy.orm import Session

from app.core.config import Settings, get_settings
from app.core.database import get_db
from app.core.errors import UnauthorizedError
from app.core.rate_limit import enforce_rate_limit
from app.models.user import User, UserSession
from app.services import auth_service

DbDep = Annotated[Session, Depends(get_db)]
SettingsDep = Annotated[Settings, Depends(get_settings)]


def get_client_ip(request: Request) -> str:
    # No proxy headers in local development; direct peer address.
    if request.client:
        return request.client.host
    return "unknown"


def get_current_user(
    request: Request,
    db: DbDep,
    settings: SettingsDep,
) -> tuple[User, UserSession]:
    """Resolve the session cookie to a live user + session, or raise 401."""
    raw_token = request.cookies.get(settings.session_cookie_name)
    resolved = auth_service.resolve_session(db, raw_token, settings)
    if resolved is None:
        raise UnauthorizedError(
            "session_expired",
            "Your session has expired. Please sign in again.",
        )
    user, session = resolved
    auth_service.touch_if_stale(db, session)
    return user, session


CurrentUser = Annotated[tuple[User, UserSession], Depends(get_current_user)]


def get_current_user_id(current: CurrentUser) -> uuid.UUID:
    return current[0].id


CurrentUserDep = Annotated[uuid.UUID, Depends(get_current_user_id)]


def rate_limit(scope: str, limit_setting: str):
    """Dependency factory: rate limit keyed by IP (+ username when present)."""

    async def dependency(
        request: Request,
        settings: SettingsDep,
    ) -> None:
        ip = get_client_ip(request)
        limit = getattr(settings, limit_setting)
        key = ip
        if scope == "login":
            # Starlette caches the receive stream, so reading the body here
            # does not consume it for the route handler downstream.
            try:
                body = await request.json()
            except Exception:
                body = None
            if isinstance(body, dict) and body.get("username"):
                key = f"{ip}:{body['username']}"
        enforce_rate_limit(
            scope, key, limit, settings.rate_window_seconds
        )

    return dependency
