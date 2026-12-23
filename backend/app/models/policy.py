"""Authorization policies: explicit expected-access rules (Phase 4).

The engine never infers authorization rules from endpoint names. A policy is
a project-scoped set of rules that state who may do what:

- function_access — an operation (scope-matched) requires a target-app role
  or specific subject; identities failing the requirement are expected DENY.
- object_access — cross-owner access to a resource class, for scope-matched
  endpoints: effect allow (e.g. admins may read others' resources) or deny.
  Without any matching rule the default is ownership-based: owner ALLOW,
  everyone else DENY.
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


class AuthorizationPolicy(Base):
    __tablename__ = "authorization_policies"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    project_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("projects.id", ondelete="CASCADE"), index=True
    )
    name: Mapped[str] = mapped_column(String(100))
    description: Mapped[str] = mapped_column(Text, default="")
    # Owner & Role Matrix | IDOR / BOLA Focus | Vertical Escalation —
    # selects which test-case generators the run emphasizes.
    mode: Mapped[str] = mapped_column(String(32), default="Owner & Role Matrix")
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    rules: Mapped[list["AuthorizationPolicyRule"]] = relationship(  # noqa: F821
        back_populates="policy",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="AuthorizationPolicyRule.priority",
    )


class AuthorizationPolicyRule(Base):
    __tablename__ = "authorization_policy_rules"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    policy_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("authorization_policies.id", ondelete="CASCADE"), index=True
    )
    rule_kind: Mapped[str] = mapped_column(String(24))  # object_access | function_access
    # Subject selection: any | identity | role.
    subject_type: Mapped[str] = mapped_column(String(16), default="any")
    # identity id or role id depending on subject_type (no FK — polymorphic).
    subject_id: Mapped[uuid.UUID | None] = mapped_column(nullable=True)
    # allow | deny (object_access); unused for function_access.
    effect: Mapped[str] = mapped_column(String(16), default="deny")
    # function_access: the target-app role required to perform the operation.
    required_role_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("roles.id", ondelete="SET NULL"), nullable=True
    )
    # Scope: explicit endpoint ids, or method + glob path pattern, or both
    # null = every endpoint in the project.
    endpoint_ids: Mapped[list | None] = mapped_column(JSONB, nullable=True)
    method: Mapped[str] = mapped_column(String(10), default="")
    path_pattern: Mapped[str] = mapped_column(String(500), default="")
    # object_access: only applies to this resource class ("" = any).
    resource_class: Mapped[str] = mapped_column(String(64), default="")
    priority: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    policy: Mapped[AuthorizationPolicy] = relationship(back_populates="rules")
