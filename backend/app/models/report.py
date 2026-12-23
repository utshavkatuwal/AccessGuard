"""Security reports and their immutable finding snapshots (Phase 5).

A report row owns a point-in-time snapshot: the full assessment context in
`snapshot` (JSONB) and one self-contained copy per finding in
report_finding_snapshots. Rendering reads ONLY these copies — later edits
to live findings never change a generated report.

Artifact paths are stored relative to the configured report storage
directory and are internal: the API never serializes them.
"""

from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, Integer, String, Text, func
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base


class SecurityReport(Base):
    __tablename__ = "security_reports"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    project_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("projects.id", ondelete="CASCADE"), index=True
    )
    # full_assessment | technical_vulnerability | executive_summary
    # | remediation_focus | test_run
    report_type: Mapped[str] = mapped_column(String(32))
    title: Mapped[str] = mapped_column(String(200))
    # building | generated | failed
    status: Mapped[str] = mapped_column(String(24), default="building")
    version: Mapped[int] = mapped_column(Integer, default=1)
    # Regenerating creates a NEW row with version+1; the parent link keeps
    # the lineage while earlier artifacts stay untouched.
    parent_report_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("security_reports.id", ondelete="SET NULL"), nullable=True
    )
    # Assessment selection at generation time (list of test_run uuid str).
    run_ids: Mapped[list] = mapped_column(JSONB, default=list, server_default="[]")
    # Immutable report context (project, scope, methodology, summary…).
    snapshot: Mapped[dict] = mapped_column(JSONB, default=dict, server_default="{}")
    # {pdf: {file, bytes, sha256}, html: {...}, json: {...}} — internal.
    artifacts: Mapped[dict] = mapped_column(JSONB, default=dict, server_default="{}")
    snapshot_bytes: Mapped[int] = mapped_column(Integer, default=0)
    error: Mapped[str] = mapped_column(Text, default="")
    generated_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_by: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), index=True
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class ReportFindingSnapshot(Base):
    """One finding, copied verbatim at report generation time."""

    __tablename__ = "report_finding_snapshots"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    report_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("security_reports.id", ondelete="CASCADE"), index=True
    )
    # Traceability only — payload below stands alone if the finding goes.
    finding_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("findings.id", ondelete="SET NULL"), nullable=True
    )
    ordinal: Mapped[int] = mapped_column(Integer, default=0)
    payload: Mapped[dict] = mapped_column(JSONB)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
