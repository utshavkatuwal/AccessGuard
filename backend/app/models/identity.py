"""Test identities: accounts belonging to the application UNDER TEST.

These are NOT AccessGuard login accounts. No passwords, tokens, or session
values for target applications are ever stored — only identifiers, role
assignment, and notes.
"""

from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, String, Text, func
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base


class TestIdentity(Base):
    __tablename__ = "test_identities"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    project_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("projects.id", ondelete="CASCADE"), index=True
    )
    name: Mapped[str] = mapped_column(String(48))
    email: Mapped[str] = mapped_column(String(255))
    # Subject identifier as known by the target application (e.g. usr_1041).
    subject_identifier: Mapped[str] = mapped_column(String(48))
    # Assigned target-application role; RESTRICT keeps referential integrity.
    role_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("roles.id", ondelete="RESTRICT"), nullable=True, index=True
    )
    # Credential *type* only (e.g. "Bearer JWT") — never a credential value.
    auth_header_type: Mapped[str] = mapped_column(String(32), default="Bearer JWT")
    notes: Mapped[str] = mapped_column(Text, default="")
    # Ownership/tenant metadata of the subject in the target app (future use).
    ownership_metadata: Mapped[dict | None] = mapped_column(JSONB, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    project: Mapped["Project"] = relationship(back_populates="identities")  # noqa: F821
    role: Mapped["TargetRole | None"] = relationship(  # noqa: F821
        back_populates=None, foreign_keys=[role_id]
    )
    # Encrypted target-app credential (Phase 4) — value never leaves the
    # encryption boundary except inside the execution worker.
    credential: Mapped["TestIdentityCredential | None"] = relationship(  # noqa: F821
        back_populates="identity", cascade="all, delete-orphan",
        passive_deletes=True, uselist=False,
    )
