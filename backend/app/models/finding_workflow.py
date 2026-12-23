"""Phase 5 finding workflow: history, correlation, and retest records.

finding_status_history is append-only: every status change, assignment,
severity override, note, correlation decision, and retest outcome writes
one row. Nothing here ever mutates a finding's execution evidence.
"""

from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import DateTime, Float, ForeignKey, String, func
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base


class FindingStatusHistory(Base):
    __tablename__ = "finding_status_history"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    finding_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("findings.id", ondelete="CASCADE"), index=True
    )
    # status_change | assignment | severity | note | correlation | retest
    event_type: Mapped[str] = mapped_column(String(24))
    # Null for note-only events.
    previous_status: Mapped[str | None] = mapped_column(String(16), nullable=True)
    new_status: Mapped[str | None] = mapped_column(String(16), nullable=True)
    user_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    # note / justification / assignee / merge target / retest outcome…
    detail: Mapped[dict] = mapped_column(JSONB, default=dict, server_default="{}")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), index=True
    )


class FindingCorrelation(Base):
    """A reviewer's decision linking two findings (merge or reject).

    Candidate suggestions are computed live from finding attributes; only
    decisions are persisted, so uncertain matches always pass through
    human review — nothing is merged automatically.
    """

    __tablename__ = "finding_correlations"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    project_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("projects.id", ondelete="CASCADE"), index=True
    )
    canonical_finding_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("findings.id", ondelete="CASCADE"), index=True
    )
    duplicate_finding_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("findings.id", ondelete="CASCADE")
    )
    # merged | rejected (suggestions are computed, not stored)
    state: Mapped[str] = mapped_column(String(16))
    match_score: Mapped[float] = mapped_column(Float, default=0.0)
    compared_attributes: Mapped[dict] = mapped_column(
        JSONB, default=dict, server_default="{}"
    )
    decided_by: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    decided_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )


class RetestRecord(Base):
    """One remediation-verification attempt, backed by a real Phase 4 run.

    outcome: fixed | still_present | inconclusive | regressed — computed
    by comparing the retest run's findings against the original finding.
    """

    __tablename__ = "retest_records"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    finding_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("findings.id", ondelete="CASCADE"), index=True
    )
    run_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("test_runs.id", ondelete="SET NULL"), nullable=True, index=True
    )
    # pending | running | completed | failed (mirrors the linked run)
    status: Mapped[str] = mapped_column(String(24), default="pending")
    # fixed | still_present | inconclusive | regressed (null until computed)
    outcome: Mapped[str | None] = mapped_column(String(24), nullable=True)
    # Finding status at the moment the retest was requested.
    original_status: Mapped[str] = mapped_column(String(16), default="")
    comparison: Mapped[dict] = mapped_column(
        JSONB, default=dict, server_default="{}"
    )
    created_by: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    finalized_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
