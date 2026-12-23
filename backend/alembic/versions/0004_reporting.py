"""Phase 5 — reporting, remediation workflow, correlation, retesting.

Additive-only: five new tables (security_reports, report_finding_snapshots,
finding_status_history, finding_correlations, retest_records) plus new
nullable/defaulted columns on findings. No existing column is modified or
dropped; no data is deleted.

Revision ID: 0004_reporting
Revises: 0003_bac_engine
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0004_reporting"
down_revision = "0003_bac_engine"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # ── security_reports ────────────────────────────────────────────────
    op.create_table(
        "security_reports",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "project_id",
            sa.Uuid(),
            sa.ForeignKey("projects.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("report_type", sa.String(32), nullable=False),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("status", sa.String(24), nullable=False, server_default="building"),
        sa.Column("version", sa.Integer(), nullable=False, server_default="1"),
        sa.Column(
            "parent_report_id",
            sa.Uuid(),
            sa.ForeignKey("security_reports.id", ondelete="SET NULL"),
            nullable=True,
        ),
        # Immutable snapshot of the assessment data at generation time.
        sa.Column("run_ids", postgresql.JSONB(astext_type=sa.Text()),
                  nullable=False, server_default="[]"),
        sa.Column("snapshot", postgresql.JSONB(astext_type=sa.Text()),
                  nullable=False, server_default="{}"),
        # Per-format artifact metadata (relative filename, bytes, sha256).
        # Paths are internal only and never serialized by the API.
        sa.Column("artifacts", postgresql.JSONB(astext_type=sa.Text()),
                  nullable=False, server_default="{}"),
        sa.Column("snapshot_bytes", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("error", sa.Text(), nullable=False, server_default=""),
        sa.Column("generated_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_by",
            sa.Uuid(),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("created_at", sa.DateTime(timezone=True),
                  nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", sa.DateTime(timezone=True),
                  nullable=False, server_default=sa.func.now()),
    )
    op.create_index("ix_security_reports_project_id", "security_reports", ["project_id"])
    op.create_index("ix_security_reports_created_by", "security_reports", ["created_by"])
    op.create_index(
        "ix_security_reports_project_created",
        "security_reports", ["project_id", "created_at"],
    )

    # ── report_finding_snapshots ────────────────────────────────────────
    op.create_table(
        "report_finding_snapshots",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "report_id",
            sa.Uuid(),
            sa.ForeignKey("security_reports.id", ondelete="CASCADE"),
            nullable=False,
        ),
        # Link preserved for traceability; payload below is self-contained,
        # so later finding changes/deletions never alter a report.
        sa.Column(
            "finding_id",
            sa.Uuid(),
            sa.ForeignKey("findings.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("ordinal", sa.Integer(), nullable=False),
        sa.Column("payload", postgresql.JSONB(astext_type=sa.Text()),
                  nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True),
                  nullable=False, server_default=sa.func.now()),
    )
    op.create_index(
        "ix_report_finding_snapshots_report_id",
        "report_finding_snapshots", ["report_id"],
    )

    # ── finding_status_history ──────────────────────────────────────────
    op.create_table(
        "finding_status_history",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "finding_id",
            sa.Uuid(),
            sa.ForeignKey("findings.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("event_type", sa.String(24), nullable=False),
        sa.Column("previous_status", sa.String(16), nullable=True),
        sa.Column("new_status", sa.String(16), nullable=True),
        sa.Column(
            "user_id",
            sa.Uuid(),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("detail", postgresql.JSONB(astext_type=sa.Text()),
                  nullable=False, server_default="{}"),
        sa.Column("created_at", sa.DateTime(timezone=True),
                  nullable=False, server_default=sa.func.now()),
    )
    op.create_index(
        "ix_finding_status_history_finding_created",
        "finding_status_history", ["finding_id", "created_at"],
    )
    op.create_index(
        "ix_finding_status_history_finding_id",
        "finding_status_history", ["finding_id"],
    )

    # ── finding_correlations ────────────────────────────────────────────
    op.create_table(
        "finding_correlations",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "project_id",
            sa.Uuid(),
            sa.ForeignKey("projects.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "canonical_finding_id",
            sa.Uuid(),
            sa.ForeignKey("findings.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "duplicate_finding_id",
            sa.Uuid(),
            sa.ForeignKey("findings.id", ondelete="CASCADE"),
            nullable=False,
        ),
        # suggested (computed live, not stored) | merged | rejected
        sa.Column("state", sa.String(16), nullable=False),
        sa.Column("match_score", sa.Float(), nullable=False, server_default="0"),
        sa.Column("compared_attributes", postgresql.JSONB(astext_type=sa.Text()),
                  nullable=False, server_default="{}"),
        sa.Column(
            "decided_by",
            sa.Uuid(),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("decided_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True),
                  nullable=False, server_default=sa.func.now()),
        sa.UniqueConstraint(
            "canonical_finding_id", "duplicate_finding_id",
            name="uq_finding_correlations_pair",
        ),
    )
    op.create_index(
        "ix_finding_correlations_project_id", "finding_correlations", ["project_id"]
    )
    op.create_index(
        "ix_finding_correlations_canonical",
        "finding_correlations", ["canonical_finding_id"],
    )

    # ── retest_records ──────────────────────────────────────────────────
    op.create_table(
        "retest_records",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "finding_id",
            sa.Uuid(),
            sa.ForeignKey("findings.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "run_id",
            sa.Uuid(),
            sa.ForeignKey("test_runs.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("status", sa.String(24), nullable=False, server_default="pending"),
        sa.Column("outcome", sa.String(24), nullable=True),
        sa.Column("original_status", sa.String(16), nullable=False, server_default=""),
        sa.Column("comparison", postgresql.JSONB(astext_type=sa.Text()),
                  nullable=False, server_default="{}"),
        sa.Column(
            "created_by",
            sa.Uuid(),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("finalized_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True),
                  nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", sa.DateTime(timezone=True),
                  nullable=False, server_default=sa.func.now()),
    )
    op.create_index("ix_retest_records_finding_id", "retest_records", ["finding_id"])
    op.create_index("ix_retest_records_run_id", "retest_records", ["run_id"])

    # ── findings: remediation workflow columns (all additive) ───────────
    op.add_column(
        "findings",
        sa.Column("assigned_to", sa.Uuid(),
                  sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
    )
    op.add_column(
        "findings",
        sa.Column("business_impact", sa.Text(),
                  nullable=False, server_default=""),
    )
    # severity_original keeps the machine-classified value forever;
    # severity_override is the human override (never rewrites history).
    op.add_column(
        "findings",
        sa.Column("severity_original", sa.String(16), nullable=True),
    )
    op.add_column(
        "findings",
        sa.Column("severity_override", sa.String(16), nullable=True),
    )
    op.add_column(
        "findings",
        sa.Column("severity_override_justification", sa.Text(),
                  nullable=False, server_default=""),
    )
    op.add_column(
        "findings",
        sa.Column("severity_overridden_by", sa.Uuid(),
                  sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
    )
    op.add_column(
        "findings",
        sa.Column("severity_overridden_at", sa.DateTime(timezone=True),
                  nullable=True),
    )
    op.add_column(
        "findings",
        sa.Column("duplicate_of", sa.Uuid(),
                  sa.ForeignKey("findings.id", ondelete="SET NULL"), nullable=True),
    )
    op.create_index("ix_findings_assigned_to", "findings", ["assigned_to"])
    op.create_index("ix_findings_duplicate_of", "findings", ["duplicate_of"])


def downgrade() -> None:
    op.drop_index("ix_findings_duplicate_of", table_name="findings")
    op.drop_index("ix_findings_assigned_to", table_name="findings")
    op.drop_column("findings", "duplicate_of")
    op.drop_column("findings", "severity_overridden_at")
    op.drop_column("findings", "severity_overridden_by")
    op.drop_column("findings", "severity_override_justification")
    op.drop_column("findings", "severity_override")
    op.drop_column("findings", "severity_original")
    op.drop_column("findings", "business_impact")
    op.drop_column("findings", "assigned_to")

    op.drop_index("ix_retest_records_run_id", table_name="retest_records")
    op.drop_index("ix_retest_records_finding_id", table_name="retest_records")
    op.drop_table("retest_records")

    op.drop_index("ix_finding_correlations_canonical", table_name="finding_correlations")
    op.drop_index("ix_finding_correlations_project_id", table_name="finding_correlations")
    op.drop_table("finding_correlations")

    op.drop_index("ix_finding_status_history_finding_id", table_name="finding_status_history")
    op.drop_index("ix_finding_status_history_finding_created", table_name="finding_status_history")
    op.drop_table("finding_status_history")

    op.drop_index("ix_report_finding_snapshots_report_id", table_name="report_finding_snapshots")
    op.drop_table("report_finding_snapshots")

    op.drop_index("ix_security_reports_project_created", table_name="security_reports")
    op.drop_index("ix_security_reports_created_by", table_name="security_reports")
    op.drop_index("ix_security_reports_project_id", table_name="security_reports")
    op.drop_table("security_reports")
