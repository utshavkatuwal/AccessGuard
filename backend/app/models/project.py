"""Projects and their authorized target configurations."""

from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import Boolean, DateTime, ForeignKey, String, Text, func
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base


class Project(Base):
    """An authorized target application owned by one platform user."""

    __tablename__ = "projects"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    owner_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    name: Mapped[str] = mapped_column(String(64))
    description: Mapped[str] = mapped_column(String(240), default="")
    # Headline target URL shown in the project list; detailed scope lives in
    # the targets table (Phase 2 stores configuration only — no requests).
    target_url: Mapped[str | None] = mapped_column(String(500), nullable=True)
    environment: Mapped[str] = mapped_column(String(16), default="Sandbox")
    scope_summary: Mapped[str] = mapped_column(String(120), default="")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    owner: Mapped["User"] = relationship(back_populates="projects")  # noqa: F821
    targets: Mapped[list[AuthorizedTarget]] = relationship(
        back_populates="project", cascade="all, delete-orphan", passive_deletes=True
    )
    identities: Mapped[list["TestIdentity"]] = relationship(  # noqa: F821
        back_populates="project", cascade="all, delete-orphan", passive_deletes=True
    )
    roles: Mapped[list["TargetRole"]] = relationship(  # noqa: F821
        back_populates="project", cascade="all, delete-orphan", passive_deletes=True
    )
    specifications: Mapped[list["ApiSpecification"]] = relationship(  # noqa: F821
        back_populates="project", cascade="all, delete-orphan", passive_deletes=True
    )
    endpoints: Mapped[list["Endpoint"]] = relationship(  # noqa: F821
        back_populates="project", cascade="all, delete-orphan", passive_deletes=True
    )


class AuthorizedTarget(Base):
    """Stored target configuration for a project.

    Phase 2 stores configuration only. Phase 4's execution worker is the
    first (and only) consumer of these URLs, and every request passes the
    centralized scope gate first. local_target_approved is the user half of
    the two-layer local-target exception: even when approved here, a private
    address is still rejected unless its exact host:port is also present in
    the operator's LOCAL_TARGET_ALLOWLIST environment setting.
    """

    __tablename__ = "targets"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    project_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("projects.id", ondelete="CASCADE"), index=True
    )
    target_name: Mapped[str] = mapped_column(String(100))
    base_url: Mapped[str] = mapped_column(String(500))
    description: Mapped[str] = mapped_column(String(500), default="")
    target_scope: Mapped[str] = mapped_column(String(32), default="Strict Host")
    allowed_paths: Mapped[str] = mapped_column(Text, default="")
    excluded_paths: Mapped[str] = mapped_column(Text, default="")
    # Explicit per-target approval for local/private test environments.
    local_target_approved: Mapped[bool] = mapped_column(Boolean, default=False)
    excluded_paths: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    project: Mapped[Project] = relationship(back_populates="targets")
