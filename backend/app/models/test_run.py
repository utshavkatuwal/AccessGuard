"""Test runs, generated cases, raw executions, and evidence (Phase 4).

Lifecycle: test_runs.status moves pending → validating → running →
completed | completed_with_errors | failed | cancelled. Long execution
happens in the standalone worker (app.bac.worker), never inside an API
request handler; the API only creates, reads, and requests cancellation.
"""

from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import (
    Boolean,
    DateTime,
    ForeignKey,
    Integer,
    String,
    Text,
    func,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base


class TestRun(Base):
    __tablename__ = "test_runs"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    project_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("projects.id", ondelete="CASCADE"), index=True
    )
    name: Mapped[str] = mapped_column(String(120), default="")
    status: Mapped[str] = mapped_column(String(24), default="pending", index=True)
    policy_mode: Mapped[str] = mapped_column(String(32), default="Owner & Role Matrix")
    # Immutable inputs: target_id, endpoint_ids, identity_ids, policy_ids,
    # modification_testing flag. The worker re-validates everything from it.
    config_snapshot: Mapped[dict] = mapped_column(
        JSONB, default=dict, server_default="{}"
    )
    cases_total: Mapped[int] = mapped_column(Integer, default=0)
    cases_completed: Mapped[int] = mapped_column(Integer, default=0)
    # {allowed, denied, confirmed, potential, inconclusive, errors}
    counts: Mapped[dict] = mapped_column(JSONB, default=dict, server_default="{}")
    cancel_requested: Mapped[bool] = mapped_column(Boolean, default=False)
    error: Mapped[str] = mapped_column(Text, default="")
    created_by: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    started_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    finished_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    cases: Mapped[list["TestCase"]] = relationship(  # noqa: F821
        back_populates="run", cascade="all, delete-orphan", passive_deletes=True
    )


class TestCase(Base):
    __tablename__ = "test_cases"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    run_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("test_runs.id", ondelete="CASCADE"), index=True
    )
    # SET NULL + method/path snapshot: deleting an endpoint must not erase
    # the historical record of what was tested.
    endpoint_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("endpoints.id", ondelete="SET NULL"), nullable=True, index=True
    )
    method: Mapped[str] = mapped_column(String(10), default="")
    path: Mapped[str] = mapped_column(String(500), default="")
    # horizontal | vertical | object_level | modification | function_level
    # | missing_auth
    case_type: Mapped[str] = mapped_column(String(32))
    # None = anonymous probe.
    subject_identity_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("test_identities.id", ondelete="SET NULL"), nullable=True
    )
    # Resource owner, or the privileged identity used as a positive control.
    peer_identity_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("test_identities.id", ondelete="SET NULL"), nullable=True
    )
    resource_class: Mapped[str] = mapped_column(String(64), default="")
    resource_identifier: Mapped[str] = mapped_column(String(255), default="")
    expected: Mapped[str] = mapped_column(String(16))  # allow | deny
    # True = positive control (a failure makes the related probe inconclusive,
    # never a finding).
    control: Mapped[bool] = mapped_column(Boolean, default=False)
    # pending | running | complete | skipped
    status: Mapped[str] = mapped_column(String(24), default="pending", index=True)
    # allowed | denied | confirmed_violation | potential_weakness
    # | inconclusive | execution_error  (null until evaluated)
    outcome: Mapped[str] = mapped_column(String(32), default="")
    detail: Mapped[dict] = mapped_column(JSONB, default=dict, server_default="{}")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    run: Mapped[TestRun] = relationship(back_populates="cases")
    executions: Mapped[list["TestExecution"]] = relationship(  # noqa: F821
        back_populates="case", cascade="all, delete-orphan", passive_deletes=True
    )
    evidence: Mapped[list["TestEvidence"]] = relationship(  # noqa: F821
        back_populates="case", cascade="all, delete-orphan", passive_deletes=True
    )


class TestExecution(Base):
    """One HTTP attempt. Credentials and auth headers are never stored."""

    __tablename__ = "test_executions"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    case_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("test_cases.id", ondelete="CASCADE"), index=True
    )
    attempt: Mapped[int] = mapped_column(Integer, default=1)
    # probe | control_baseline | pre_check | post_check | restore
    step: Mapped[str] = mapped_column(String(32), default="probe")
    subject_identity_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("test_identities.id", ondelete="SET NULL"), nullable=True
    )
    request_method: Mapped[str] = mapped_column(String(10), default="")
    request_url: Mapped[str] = mapped_column(Text, default="")
    # Auth headers replaced with [REDACTED] before persistence.
    request_headers: Mapped[dict] = mapped_column(
        JSONB, default=dict, server_default="{}"
    )
    request_body_excerpt: Mapped[str] = mapped_column(Text, default="")
    response_status: Mapped[int | None] = mapped_column(Integer, nullable=True)
    response_headers: Mapped[dict] = mapped_column(
        JSONB, default=dict, server_default="{}"
    )
    response_size: Mapped[int | None] = mapped_column(Integer, nullable=True)
    response_excerpt: Mapped[str] = mapped_column(Text, default="")
    duration_ms: Mapped[int] = mapped_column(Integer, default=0)
    error: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    case: Mapped[TestCase] = relationship(back_populates="executions")


class TestEvidence(Base):
    """Authorization comparison for a case — redacted, reproducible."""

    __tablename__ = "test_evidence"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    case_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("test_cases.id", ondelete="CASCADE"), index=True
    )
    execution_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("test_executions.id", ondelete="SET NULL"), nullable=True
    )
    expected_outcome: Mapped[str] = mapped_column(String(16))
    # allowed | denied | confirmed_violation | potential_weakness
    # | inconclusive | execution_error
    classification: Mapped[str] = mapped_column(String(32))
    # status_match, resource_identity_matched, matched_signals, similarity,
    # state_changed, sensitive_fields — comparison facts, no secrets.
    comparison: Mapped[dict] = mapped_column(
        JSONB, default=dict, server_default="{}"
    )
    detail: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    case: Mapped[TestCase] = relationship(back_populates="evidence")
