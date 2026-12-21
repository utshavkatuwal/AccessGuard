"""Discovered API endpoints — the project-scoped endpoint inventory.

Each row is one operation: the (project_id, method, path) triple is unique,
so GET and DELETE on the same path are distinct endpoints. Structured
OpenAPI metadata (parameters, request body, responses, security) lives in
JSONB columns; category is a transparent classification label, never a
vulnerability claim.
"""

from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import (
    Boolean,
    DateTime,
    ForeignKey,
    Index,
    String,
    Text,
    UniqueConstraint,
    func,
)
from sqlalchemy.dialects import postgresql
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base


class Endpoint(Base):
    """A single discovered or manually recorded API operation."""

    __tablename__ = "endpoints"
    __table_args__ = (
        UniqueConstraint(
            "project_id", "method", "path", name="uq_endpoints_project_method_path"
        ),
        Index("ix_endpoints_project_method", "project_id", "method"),
        Index("ix_endpoints_project_path", "project_id", "path"),
        Index("ix_endpoints_project_category", "project_id", "category"),
        Index("ix_endpoints_tags_gin", "tags", postgresql_using="gin"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    project_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("projects.id", ondelete="CASCADE"), index=True
    )
    # SET NULL: deleting a specification keeps the inventory; endpoints then
    # record their origin as "imported, spec no longer retained".
    specification_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("api_specifications.id", ondelete="SET NULL"), nullable=True
    )
    method: Mapped[str] = mapped_column(String(10))
    path: Mapped[str] = mapped_column(String(500))
    operation_id: Mapped[str | None] = mapped_column(String(255), nullable=True)
    summary: Mapped[str] = mapped_column(String(500), default="")
    description: Mapped[str] = mapped_column(Text, default="")
    category: Mapped[str] = mapped_column(String(32), default="other")
    tags: Mapped[list] = mapped_column(
        postgresql.JSONB, default=list, server_default="[]"
    )
    # {"required": [scheme names], "optional": [scheme names],
    #  "inherited": bool — true when taken from the root-level security}
    security: Mapped[dict] = mapped_column(
        postgresql.JSONB, default=dict, server_default="{}"
    )
    parameters: Mapped[list] = mapped_column(
        postgresql.JSONB, default=list, server_default="[]"
    )
    request_body: Mapped[dict | None] = mapped_column(postgresql.JSONB, nullable=True)
    responses: Mapped[dict] = mapped_column(
        postgresql.JSONB, default=dict, server_default="{}"
    )
    deprecated: Mapped[bool] = mapped_column(Boolean, default=False)
    discovery_source: Mapped[str] = mapped_column(String(24),
                                                   default="openapi_import")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    project: Mapped["Project"] = relationship(back_populates="endpoints")  # noqa: F821
    specification: Mapped[ApiSpecification | None] = relationship(  # noqa: F821
        back_populates="endpoints"
    )
