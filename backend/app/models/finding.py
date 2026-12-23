"""Findings: reviewed authorization violations with evidence (Phase 4).

Severity is assigned ONLY to confirmed findings, using the documented
matrix in ARCHITECTURE.md (write-impacting violations → critical, read
violations → high). Potential findings carry no severity. Status changes
are user-driven and audited through audit_events.
"""

from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, String, Text, func
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base


class Finding(Base):
    __tablename__ = "findings"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    project_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("projects.id", ondelete="CASCADE"), index=True
    )
    run_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("test_runs.id", ondelete="SET NULL"), nullable=True, index=True
    )
    case_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("test_cases.id", ondelete="SET NULL"), nullable=True
    )
    endpoint_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("endpoints.id", ondelete="SET NULL"), nullable=True
    )
    # Snapshots so the finding stays meaningful if the endpoint changes.
    method: Mapped[str] = mapped_column(String(10), default="")
    path: Mapped[str] = mapped_column(String(500), default="")
    # bola_idor | horizontal_escalation | vertical_escalation
    # | missing_authorization | function_level | modification
    finding_type: Mapped[str] = mapped_column(String(32), index=True)
    title: Mapped[str] = mapped_column(String(200))
    description: Mapped[str] = mapped_column(Text, default="")
    # Masked (e.g. usr_…41) — the raw id lives only on test_cases.
    resource_class: Mapped[str] = mapped_column(String(64), default="")
    resource_identifier: Mapped[str] = mapped_column(String(255), default="")
    affected_identity_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("test_identities.id", ondelete="SET NULL"), nullable=True
    )
    affected_role: Mapped[str] = mapped_column(String(64), default="")
    expected_behavior: Mapped[str] = mapped_column(Text, default="")
    observed_behavior: Mapped[str] = mapped_column(Text, default="")
    # Redacted evidence summary + execution ids for drill-down.
    evidence: Mapped[dict] = mapped_column(
        JSONB, default=dict, server_default="{}"
    )
    # confirmed | potential
    confidence: Mapped[str] = mapped_column(String(16), index=True)
    # critical | high — null unless confidence == confirmed.
    severity: Mapped[str | None] = mapped_column(String(16), nullable=True)
    # open | confirmed | accepted_risk | resolved | false_positive
    status: Mapped[str] = mapped_column(String(16), default="open", index=True)
    remediation: Mapped[str] = mapped_column(Text, default="")
    first_detected_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    last_observed_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
