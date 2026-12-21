"""endpoint discovery — api_specifications, endpoints

Revision ID: 0002_endpoint_discovery
Revises: 0001_initial
Create Date: 2026-12-20

Additive only: creates two new tables and their indexes. No existing
table, data, or migration is modified.
"""
from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0002_endpoint_discovery"
down_revision = "0001_initial"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "api_specifications",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("project_id", sa.Uuid(),
                  sa.ForeignKey("projects.id", ondelete="CASCADE"),
                  nullable=False),
        sa.Column("original_filename", sa.String(255), nullable=False,
                  server_default=""),
        sa.Column("spec_version", sa.String(32), nullable=False,
                  server_default=""),
        sa.Column("spec_format", sa.String(16), nullable=False,
                  server_default="openapi"),
        sa.Column("spec_title", sa.String(255), nullable=False,
                  server_default=""),
        sa.Column("import_status", sa.String(16), nullable=False,
                  server_default="imported"),
        sa.Column("content_hash", sa.String(64), nullable=False),
        sa.Column("raw_content", sa.Text(), nullable=False, server_default=""),
        sa.Column("operation_count", sa.Integer(), nullable=False,
                  server_default="0"),
        sa.Column("imported_at", sa.DateTime(timezone=True),
                  server_default=sa.text("now()"), nullable=False),
        sa.Column("created_by", sa.Uuid(),
                  sa.ForeignKey("users.id", ondelete="SET NULL"),
                  nullable=True),
    )
    op.create_index("ix_api_specifications_project_id", "api_specifications",
                    ["project_id"])
    op.create_index("ix_api_specifications_content_hash", "api_specifications",
                    ["content_hash"])

    op.create_table(
        "endpoints",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("project_id", sa.Uuid(),
                  sa.ForeignKey("projects.id", ondelete="CASCADE"),
                  nullable=False),
        sa.Column("specification_id", sa.Uuid(),
                  sa.ForeignKey("api_specifications.id", ondelete="SET NULL"),
                  nullable=True),
        sa.Column("method", sa.String(10), nullable=False),
        sa.Column("path", sa.String(500), nullable=False),
        sa.Column("operation_id", sa.String(255), nullable=True),
        sa.Column("summary", sa.String(500), nullable=False, server_default=""),
        sa.Column("description", sa.Text(), nullable=False, server_default=""),
        sa.Column("category", sa.String(32), nullable=False,
                  server_default="other"),
        sa.Column("tags", postgresql.JSONB(), nullable=False,
                  server_default=sa.text("'[]'::jsonb")),
        sa.Column("security", postgresql.JSONB(), nullable=False,
                  server_default=sa.text("'{}'::jsonb")),
        sa.Column("parameters", postgresql.JSONB(), nullable=False,
                  server_default=sa.text("'[]'::jsonb")),
        sa.Column("request_body", postgresql.JSONB(), nullable=True),
        sa.Column("responses", postgresql.JSONB(), nullable=False,
                  server_default=sa.text("'{}'::jsonb")),
        sa.Column("deprecated", sa.Boolean(), nullable=False,
                  server_default=sa.text("false")),
        sa.Column("discovery_source", sa.String(24), nullable=False,
                  server_default="openapi_import"),
        sa.Column("created_at", sa.DateTime(timezone=True),
                  server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True),
                  server_default=sa.text("now()"), nullable=False),
        sa.UniqueConstraint("project_id", "method", "path",
                            name="uq_endpoints_project_method_path"),
    )
    op.create_index("ix_endpoints_project_id", "endpoints", ["project_id"])
    op.create_index("ix_endpoints_project_method", "endpoints",
                    ["project_id", "method"])
    op.create_index("ix_endpoints_project_path", "endpoints",
                    ["project_id", "path"])
    op.create_index("ix_endpoints_project_category", "endpoints",
                    ["project_id", "category"])
    op.create_index("ix_endpoints_tags_gin", "endpoints", ["tags"],
                    postgresql_using="gin")


def downgrade() -> None:
    op.drop_table("endpoints")
    op.drop_table("api_specifications")
