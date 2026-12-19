"""Authentication business logic: registration, login, session lifecycle."""

from __future__ import annotations

import uuid
from datetime import datetime, timezone

from sqlalchemy.orm import Session

from app.core.config import Settings
from app.core.errors import ConflictError, UnauthorizedError, ValidationError
from app.core.security import (
    generate_session_token,
    hash_password,
    hash_session_token,
    session_expiry,
    verify_password,
)
from app.models.user import User, UserSession
from app.repositories import audit_repo, user_repo


def register_user(db: Session, *, username: str, email: str,
                  password: str) -> User:
    """Create an account. Raises 409 on duplicate username/email."""
    if user_repo.username_exists(db, username):
        raise ConflictError(
            "username_taken", "That username is already registered."
        )
    if user_repo.email_exists(db, email):
        raise ConflictError(
            "email_taken", "That email address is already registered."
        )
    if len(password) < 8:
        raise ValidationError("Password must be at least 8 characters.")

    user = user_repo.create_user(
        db,
        username=username,
        email=email.lower(),
        password_hash=hash_password(password),
    )
    audit_repo.record(
        db, user_id=user.id, action="register", entity_type="user",
        entity_id=str(user.id), payload={"username": username},
    )
    return user


def authenticate(db: Session, *, username: str, password: str,
                 client_ip: str) -> User:
    """Verify credentials. Generic failure message — no user enumeration."""
    user = user_repo.get_by_username(db, username)
    if user is None:
        # Spend comparable time so unknown-user and wrong-password look alike.
        verify_password(hash_password("decoy-password-12345"), "decoy-password")
        raise UnauthorizedError(
            "invalid_credentials", "Incorrect username or password."
        )
    if not verify_password(user.password_hash, password):
        raise UnauthorizedError(
            "invalid_credentials", "Incorrect username or password."
        )
    if user.account_status != "active":
        raise UnauthorizedError(
            "account_disabled", "This account is not available."
        )
    return user


def start_session(db: Session, user: User,
                  settings: Settings) -> tuple[str, UserSession]:
    """Issue a new session; returns (raw token, session row)."""
    raw_token = generate_session_token()
    session = user_repo.create_session(
        db,
        user_id=user.id,
        token_hash=hash_session_token(raw_token),
        expires_at=session_expiry(settings.session_ttl_days),
    )
    user_repo.record_login(db, user)
    audit_repo.record(
        db, user_id=user.id, action="login", entity_type="session",
        entity_id=str(session.id), payload={"username": user.username},
    )
    return raw_token, session


def resolve_session(db: Session, raw_token: str | None,
                    settings: Settings) -> tuple[User, UserSession] | None:
    """Hash the cookie token and look up a live session + its user."""
    if not raw_token:
        return None
    session = user_repo.get_session_by_token_hash(
        db, hash_session_token(raw_token)
    )
    if session is None:
        return None
    if session.revoked_at is not None:
        return None
    now = datetime.now(timezone.utc)
    expires = session.expires_at
    if expires.tzinfo is None:
        expires = expires.replace(tzinfo=timezone.utc)
    if expires <= now:
        return None
    user = user_repo.get_by_id(db, session.user_id)
    if user is None or user.account_status != "active":
        return None
    return user, session


def logout(db: Session, user: User, session: UserSession) -> None:
    user_repo.revoke_session(db, session)
    audit_repo.record(
        db, user_id=user.id, action="logout", entity_type="session",
        entity_id=str(session.id),
    )


def touch_if_stale(db: Session, session: UserSession,
                   min_interval_seconds: int = 300) -> None:
    """Refresh last_used_at at most once per interval (write amplification)."""
    last = session.last_used_at
    if last.tzinfo is None:
        last = last.replace(tzinfo=timezone.utc)
    if (datetime.now(timezone.utc) - last).total_seconds() >= min_interval_seconds:
        user_repo.touch_session(db, session)
