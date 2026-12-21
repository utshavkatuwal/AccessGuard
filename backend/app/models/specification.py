"""Imported API specifications (endpoint discovery source).

Phase 3 stores the original specification text so import history survives
and an import can be audited or re-previewed. Nothing in this table is ever
executed or fetched — specifications are parsed in memory only.
"""

from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, Integer, String, Text, func
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base


class ApiSpecification(Base):
    """One accepted specification import for a project."""

    __tablename__ = "api_specifications"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    project_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("projects.id", ondelete="CASCADE"), index=True
    )
    original_filename: Mapped[str] = mapped_column(String(255), default="")
    spec_version: Mapped[str] = mapped_column(String(32), default="")
    spec_format: Mapped[str] = mapped_column(String(16), default="openapi")
    spec_title: Mapped[str] = mapped_column(String(255), default="")
    import_status: Mapped[str] = mapped_column(String(16), default="imported")
    # sha256 of the normalized source text — used to surface repeat imports,
    # never unique-constrained so an idempotent re-import stays legal.
    content_hash: Mapped[str] = mapped_column(String(64), index=True)
    raw_content: Mapped[str] = mapped_column(Text, default="")
    operation_count: Mapped[int] = mapped_column(Integer, default=0)
    imported_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    created_by: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )

    project: Mapped["Project"] = relationship(back_populates="specifications")  # noqa: F821
    endpoints: Mapped[list["Endpoint"]] = relationship(  # noqa: F821
        back_populates="specification"
    )
