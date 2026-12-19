"""User and session data access. All SQL for accounts lives here."""

from __future__ import annotations

import uuid
from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.user import User, UserSession


def get_by_username(db: Session, username: str) -> User | None:
    return db.execute(
        select(User).where(User.username == username)
    ).scalar_one_or_none()


def get_by_email(db: Session, email: str) -> User | None:
    return db.execute(
        select(User).where(User.email == email)
    ).scalar_one_or_none()


def get_by_id(db: Session, user_id: uuid.UUID) -> User | None:
    return db.execute(select(User).where(User.id == user_id)).scalar_one_or_none()


def create_user(db: Session, *, username: str, email: str,
                password_hash: str) -> User:
    user = User(username=username, email=email, password_hash=password_hash)
    db.add(user)
    db.flush()
    return user


def username_exists(db: Session, username: str) -> bool:
    return get_by_username(db, username) is not None


def email_exists(db: Session, email: str) -> bool:
    return get_by_email(db, email) is not None


# ── Sessions ──────────────────────────────────────────────────────────────


def create_session(db: Session, *, user_id: uuid.UUID, token_hash: str,
                   expires_at: datetime) -> UserSession:
    session = UserSession(
        user_id=user_id, token_hash=token_hash, expires_at=expires_at
    )
    db.add(session)
    db.flush()
    return session


def get_session_by_token_hash(db: Session, token_hash: str) -> UserSession | None:
    return db.execute(
        select(UserSession).where(UserSession.token_hash == token_hash)
    ).scalar_one_or_none()


def revoke_session(db: Session, session: UserSession) -> None:
    session.revoked_at = datetime.now(timezone.utc)
    db.flush()


def revoke_all_for_user(db: Session, user_id: uuid.UUID) -> None:
    db.execute(
        UserSession.__table__.update()
        .where(UserSession.user_id == user_id, UserSession.revoked_at.is_(None))
        .values(revoked_at=datetime.now(timezone.utc))
    )


def touch_session(db: Session, session: UserSession) -> None:
    session.last_used_at = datetime.now(timezone.utc)
    db.flush()


def record_login(db: Session, user: User) -> None:
    user.last_login_at = datetime.now(timezone.utc)
    db.flush()
