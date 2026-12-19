"""Audit event data access."""

from __future__ import annotations

import uuid

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.audit import AuditEvent


def record(db: Session, *, user_id: uuid.UUID | None, action: str,
           entity_type: str = "", entity_id: str | None = None,
           payload: dict | None = None) -> AuditEvent:
    event = AuditEvent(
        user_id=user_id,
        action=action,
        entity_type=entity_type,
        payload={**(payload or {}), **({"entityId": str(entity_id)} if entity_id else {})},
    )
    db.add(event)
    db.flush()
    return event


def list_recent(db: Session, user_id: uuid.UUID, limit: int = 50) -> list[AuditEvent]:
    return list(
        db.execute(
            select(AuditEvent)
            .where(AuditEvent.user_id == user_id)
            .order_by(AuditEvent.created_at.desc())
            .limit(limit)
        ).scalars()
    )
