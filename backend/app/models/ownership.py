"""Resource ownership mappings for authorization testing.

Declares which target-application identity owns which resource identifier,
so the engine can compare an observed access against an explicit expectation
instead of guessing from URL shapes. Identifiers are synthetic test data the
user supplies — numeric ids are never assumed vulnerable.
"""

from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import (
    Boolean,
    DateTime,
    ForeignKey,
    String,
    UniqueConstraint,
    func,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base


class ResourceOwnership(Base):
    __tablename__ = "resource_ownership"
    __table_args__ = (
        UniqueConstraint(
            "project_id",
            "resource_class",
            "resource_identifier",
            name="uq_ownership_project_class_identifier",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    project_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("projects.id", ondelete="CASCADE"), index=True
    )
    # Class token used to match endpoint parameters: "user" matches a
    # {user_id} path parameter (see bac/generation.py matching rules).
    resource_class: Mapped[str] = mapped_column(String(64))
    resource_identifier: Mapped[str] = mapped_column(String(255))
    owner_identity_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("test_identities.id", ondelete="CASCADE"), index=True
    )
    # Optional explicit parameter association (e.g. "user_id"). When set it
    # takes precedence over resource_class matching.
    parameter_name: Mapped[str] = mapped_column(String(64), default="")
    # Explicit approval for reversible modification tests (Test D).
    # DELETE is never generated regardless of this flag.
    allow_modification: Mapped[bool] = mapped_column(Boolean, default=False)
    metadata_: Mapped[dict | None] = mapped_column("metadata", JSONB, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    owner: Mapped["TestIdentity"] = relationship(  # noqa: F821
        foreign_keys=[owner_identity_id]
    )
