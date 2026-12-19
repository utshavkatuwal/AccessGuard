"""Audit event schemas."""

from __future__ import annotations

import uuid
from datetime import datetime

from app.schemas.common import CamelModel


class AuditEventOut(CamelModel):
    id: int
    user_id: uuid.UUID | None
    action: str
    entity_type: str
    payload: dict
    created_at: datetime
