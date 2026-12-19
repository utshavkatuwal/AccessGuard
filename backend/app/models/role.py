"""Target-application role definitions (per project).

These describe the authorization structure of the application UNDER TEST.
They are deliberately unrelated to AccessGuard's own platform authorization
(authenticated session + account status).
"""

from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, String, UniqueConstraint, func
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base


class TargetRole(Base):
    __tablename__ = "roles"
    __table_args__ = (
        UniqueConstraint("project_id", "name", name="uq_roles_project_name"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    project_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("projects.id", ondelete="CASCADE"), index=True
    )
    name: Mapped[str] = mapped_column(String(48))
    privilege_level: Mapped[str] = mapped_column(String(16), default="Standard")
    description: Mapped[str] = mapped_column(String(240), default="")
    permissions_summary: Mapped[str] = mapped_column(String(240), default="")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    project: Mapped["Project"] = relationship(back_populates="roles")  # noqa: F821
