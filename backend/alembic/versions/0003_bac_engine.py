"""bac engine — credentials, ownership, policies, runs, evidence, findings

Revision ID: 0003_bac_engine
Revises: 0002_endpoint_discovery
Create Date: 2026-12-21

Additive only: creates nine new tables, their indexes, and one new column
on targets (local_target_approved, default false). No existing table,
data, or migration is modified or dropped.
"""
from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0003_bac_engine"
down_revision = "0002_endpoint_discovery"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # ── Encrypted target-app credentials ──────────────────────────────
    op.create_table(
        "test_identity_credentials",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("identity_id", sa.Uuid(),
                  sa.ForeignKey("test_identities.id", ondelete="CASCADE"),
                  nullable=False, unique=True),
        sa.Column("auth_type", sa.String(24), nullable=False),
        sa.Column("encrypted_payload", sa.Text(), nullable=False),
        sa.Column("header_name", sa.String(64), nullable=False,
                  server_default=""),
        sa.Column("created_at", sa.DateTime(timezone=True),
                  server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True),
                  server_default=sa.text("now()"), nullable=False),
    )
    op.create_index("ix_test_identity_credentials_identity_id",
                    "test_identity_credentials", ["identity_id"], unique=True)

    # ── Resource ownership mappings ───────────────────────────────────
    op.create_table(
        "resource_ownership",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("project_id", sa.Uuid(),
                  sa.ForeignKey("projects.id", ondelete="CASCADE"),
                  nullable=False),
        sa.Column("resource_class", sa.String(64), nullable=False),
        sa.Column("resource_identifier", sa.String(255), nullable=False),
        sa.Column("owner_identity_id", sa.Uuid(),
                  sa.ForeignKey("test_identities.id", ondelete="CASCADE"),
                  nullable=False),
        sa.Column("parameter_name", sa.String(64), nullable=False,
                  server_default=""),
        sa.Column("allow_modification", sa.Boolean(), nullable=False,
                  server_default="false"),
        sa.Column("metadata", postgresql.JSONB(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True),
                  server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True),
                  server_default=sa.text("now()"), nullable=False),
        sa.UniqueConstraint("project_id", "resource_class",
                            "resource_identifier",
                            name="uq_ownership_project_class_identifier"),
    )
    op.create_index("ix_resource_ownership_project_id", "resource_ownership",
                    ["project_id"])
    op.create_index("ix_resource_ownership_owner_identity_id",
                    "resource_ownership", ["owner_identity_id"])

    # ── Authorization policies + rules ────────────────────────────────
    op.create_table(
        "authorization_policies",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("project_id", sa.Uuid(),
                  sa.ForeignKey("projects.id", ondelete="CASCADE"),
                  nullable=False),
        sa.Column("name", sa.String(100), nullable=False),
        sa.Column("description", sa.Text(), nullable=False, server_default=""),
        sa.Column("mode", sa.String(32), nullable=False,
                  server_default="Owner & Role Matrix"),
        sa.Column("enabled", sa.Boolean(), nullable=False,
                  server_default="true"),
        sa.Column("created_at", sa.DateTime(timezone=True),
                  server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True),
                  server_default=sa.text("now()"), nullable=False),
    )
    op.create_index("ix_authorization_policies_project_id",
                    "authorization_policies", ["project_id"])

    op.create_table(
        "authorization_policy_rules",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("policy_id", sa.Uuid(),
                  sa.ForeignKey("authorization_policies.id",
                                ondelete="CASCADE"),
                  nullable=False),
        sa.Column("rule_kind", sa.String(24), nullable=False),
        sa.Column("subject_type", sa.String(16), nullable=False,
                  server_default="any"),
        sa.Column("subject_id", sa.Uuid(), nullable=True),
        sa.Column("effect", sa.String(16), nullable=False,
                  server_default="deny"),
        sa.Column("required_role_id", sa.Uuid(),
                  sa.ForeignKey("roles.id", ondelete="SET NULL"),
                  nullable=True),
        sa.Column("endpoint_ids", postgresql.JSONB(), nullable=True),
        sa.Column("method", sa.String(10), nullable=False, server_default=""),
        sa.Column("path_pattern", sa.String(500), nullable=False,
                  server_default=""),
        sa.Column("resource_class", sa.String(64), nullable=False,
                  server_default=""),
        sa.Column("priority", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("created_at", sa.DateTime(timezone=True),
                  server_default=sa.text("now()"), nullable=False),
    )
    op.create_index("ix_authorization_policy_rules_policy_id",
                    "authorization_policy_rules", ["policy_id"])

    # ── Test runs / cases / executions / evidence ─────────────────────
    op.create_table(
        "test_runs",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("project_id", sa.Uuid(),
                  sa.ForeignKey("projects.id", ondelete="CASCADE"),
                  nullable=False),
        sa.Column("name", sa.String(120), nullable=False, server_default=""),
        sa.Column("status", sa.String(24), nullable=False,
                  server_default="pending"),
        sa.Column("policy_mode", sa.String(32), nullable=False,
                  server_default="Owner & Role Matrix"),
        sa.Column("config_snapshot", postgresql.JSONB(), nullable=False,
                  server_default=sa.text("'{}'::jsonb")),
        sa.Column("cases_total", sa.Integer(), nullable=False,
                  server_default="0"),
        sa.Column("cases_completed", sa.Integer(), nullable=False,
                  server_default="0"),
        sa.Column("counts", postgresql.JSONB(), nullable=False,
                  server_default=sa.text("'{}'::jsonb")),
        sa.Column("cancel_requested", sa.Boolean(), nullable=False,
                  server_default="false"),
        sa.Column("error", sa.Text(), nullable=False, server_default=""),
        sa.Column("created_by", sa.Uuid(),
                  sa.ForeignKey("users.id", ondelete="SET NULL"),
                  nullable=True),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("finished_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True),
                  server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True),
                  server_default=sa.text("now()"), nullable=False),
    )
    op.create_index("ix_test_runs_project_id", "test_runs", ["project_id"])
    op.create_index("ix_test_runs_status", "test_runs", ["status"])

    op.create_table(
        "test_cases",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("run_id", sa.Uuid(),
                  sa.ForeignKey("test_runs.id", ondelete="CASCADE"),
                  nullable=False),
        sa.Column("endpoint_id", sa.Uuid(),
                  sa.ForeignKey("endpoints.id", ondelete="SET NULL"),
                  nullable=True),
        sa.Column("method", sa.String(10), nullable=False, server_default=""),
        sa.Column("path", sa.String(500), nullable=False, server_default=""),
        sa.Column("case_type", sa.String(32), nullable=False),
        sa.Column("subject_identity_id", sa.Uuid(),
                  sa.ForeignKey("test_identities.id", ondelete="SET NULL"),
                  nullable=True),
        sa.Column("peer_identity_id", sa.Uuid(),
                  sa.ForeignKey("test_identities.id", ondelete="SET NULL"),
                  nullable=True),
        sa.Column("resource_class", sa.String(64), nullable=False,
                  server_default=""),
        sa.Column("resource_identifier", sa.String(255), nullable=False,
                  server_default=""),
        sa.Column("expected", sa.String(16), nullable=False),
        sa.Column("control", sa.Boolean(), nullable=False,
                  server_default="false"),
        sa.Column("status", sa.String(24), nullable=False,
                  server_default="pending"),
        sa.Column("outcome", sa.String(32), nullable=False, server_default=""),
        sa.Column("detail", postgresql.JSONB(), nullable=False,
                  server_default=sa.text("'{}'::jsonb")),
        sa.Column("created_at", sa.DateTime(timezone=True),
                  server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True),
                  server_default=sa.text("now()"), nullable=False),
    )
    op.create_index("ix_test_cases_run_id", "test_cases", ["run_id"])
    op.create_index("ix_test_cases_endpoint_id", "test_cases", ["endpoint_id"])
    op.create_index("ix_test_cases_status", "test_cases", ["status"])

    op.create_table(
        "test_executions",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("case_id", sa.Uuid(),
                  sa.ForeignKey("test_cases.id", ondelete="CASCADE"),
                  nullable=False),
        sa.Column("attempt", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("step", sa.String(32), nullable=False,
                  server_default="probe"),
        sa.Column("subject_identity_id", sa.Uuid(),
                  sa.ForeignKey("test_identities.id", ondelete="SET NULL"),
                  nullable=True),
        sa.Column("request_method", sa.String(10), nullable=False,
                  server_default=""),
        sa.Column("request_url", sa.Text(), nullable=False, server_default=""),
        sa.Column("request_headers", postgresql.JSONB(), nullable=False,
                  server_default=sa.text("'{}'::jsonb")),
        sa.Column("request_body_excerpt", sa.Text(), nullable=False,
                  server_default=""),
        sa.Column("response_status", sa.Integer(), nullable=True),
        sa.Column("response_headers", postgresql.JSONB(), nullable=False,
                  server_default=sa.text("'{}'::jsonb")),
        sa.Column("response_size", sa.Integer(), nullable=True),
        sa.Column("response_excerpt", sa.Text(), nullable=False,
                  server_default=""),
        sa.Column("duration_ms", sa.Integer(), nullable=False,
                  server_default="0"),
        sa.Column("error", sa.Text(), nullable=False, server_default=""),
        sa.Column("created_at", sa.DateTime(timezone=True),
                  server_default=sa.text("now()"), nullable=False),
    )
    op.create_index("ix_test_executions_case_id", "test_executions",
                    ["case_id"])

    op.create_table(
        "test_evidence",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("case_id", sa.Uuid(),
                  sa.ForeignKey("test_cases.id", ondelete="CASCADE"),
                  nullable=False),
        sa.Column("execution_id", sa.Uuid(),
                  sa.ForeignKey("test_executions.id", ondelete="SET NULL"),
                  nullable=True),
        sa.Column("expected_outcome", sa.String(16), nullable=False),
        sa.Column("classification", sa.String(32), nullable=False),
        sa.Column("comparison", postgresql.JSONB(), nullable=False,
                  server_default=sa.text("'{}'::jsonb")),
        sa.Column("detail", sa.Text(), nullable=False, server_default=""),
        sa.Column("created_at", sa.DateTime(timezone=True),
                  server_default=sa.text("now()"), nullable=False),
    )
    op.create_index("ix_test_evidence_case_id", "test_evidence", ["case_id"])

    # ── Findings ──────────────────────────────────────────────────────
    op.create_table(
        "findings",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("project_id", sa.Uuid(),
                  sa.ForeignKey("projects.id", ondelete="CASCADE"),
                  nullable=False),
        sa.Column("run_id", sa.Uuid(),
                  sa.ForeignKey("test_runs.id", ondelete="SET NULL"),
                  nullable=True),
        sa.Column("case_id", sa.Uuid(),
                  sa.ForeignKey("test_cases.id", ondelete="SET NULL"),
                  nullable=True),
        sa.Column("endpoint_id", sa.Uuid(),
                  sa.ForeignKey("endpoints.id", ondelete="SET NULL"),
                  nullable=True),
        sa.Column("method", sa.String(10), nullable=False, server_default=""),
        sa.Column("path", sa.String(500), nullable=False, server_default=""),
        sa.Column("finding_type", sa.String(32), nullable=False),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("description", sa.Text(), nullable=False, server_default=""),
        sa.Column("resource_class", sa.String(64), nullable=False,
                  server_default=""),
        sa.Column("resource_identifier", sa.String(255), nullable=False,
                  server_default=""),
        sa.Column("affected_identity_id", sa.Uuid(),
                  sa.ForeignKey("test_identities.id", ondelete="SET NULL"),
                  nullable=True),
        sa.Column("affected_role", sa.String(64), nullable=False,
                  server_default=""),
        sa.Column("expected_behavior", sa.Text(), nullable=False,
                  server_default=""),
        sa.Column("observed_behavior", sa.Text(), nullable=False,
                  server_default=""),
        sa.Column("evidence", postgresql.JSONB(), nullable=False,
                  server_default=sa.text("'{}'::jsonb")),
        sa.Column("confidence", sa.String(16), nullable=False),
        sa.Column("severity", sa.String(16), nullable=True),
        sa.Column("status", sa.String(16), nullable=False,
                  server_default="open"),
        sa.Column("remediation", sa.Text(), nullable=False, server_default=""),
        sa.Column("first_detected_at", sa.DateTime(timezone=True),
                  server_default=sa.text("now()"), nullable=False),
        sa.Column("last_observed_at", sa.DateTime(timezone=True),
                  server_default=sa.text("now()"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True),
                  server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True),
                  server_default=sa.text("now()"), nullable=False),
    )
    op.create_index("ix_findings_project_id", "findings", ["project_id"])
    op.create_index("ix_findings_run_id", "findings", ["run_id"])
    op.create_index("ix_findings_finding_type", "findings", ["finding_type"])
    op.create_index("ix_findings_confidence", "findings", ["confidence"])
    op.create_index("ix_findings_status", "findings", ["status"])

    # ── Targets: user half of the local-target exception ──────────────
    op.add_column(
        "targets",
        sa.Column("local_target_approved", sa.Boolean(), nullable=False,
                  server_default="false"),
    )


def downgrade() -> None:
    op.drop_column("targets", "local_target_approved")
    op.drop_table("findings")
    op.drop_table("test_evidence")
    op.drop_table("test_executions")
    op.drop_table("test_cases")
    op.drop_table("test_runs")
    op.drop_table("authorization_policy_rules")
    op.drop_table("authorization_policies")
    op.drop_table("resource_ownership")
    op.drop_table("test_identity_credentials")
