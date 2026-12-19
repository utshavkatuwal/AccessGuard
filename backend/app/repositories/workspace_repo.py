"""Test-identity and target-role data access (owner-scoped)."""

from __future__ import annotations

import uuid

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.identity import TestIdentity
from app.models.project import Project
from app.models.role import TargetRole


def _owned_project_filter(owner_id: uuid.UUID):
    return Project.owner_id == owner_id


# ── Roles ─────────────────────────────────────────────────────────────────


def list_roles(db: Session, project_id: uuid.UUID) -> list[TargetRole]:
    return list(
        db.execute(
            select(TargetRole)
            .where(TargetRole.project_id == project_id)
            .order_by(TargetRole.created_at.asc())
        ).scalars()
    )


def list_roles_for_owner(db: Session, owner_id: uuid.UUID) -> list[TargetRole]:
    return list(
        db.execute(
            select(TargetRole)
            .join(Project, TargetRole.project_id == Project.id)
            .where(_owned_project_filter(owner_id))
            .order_by(TargetRole.created_at.asc())
        ).scalars()
    )


def get_role(db: Session, owner_id: uuid.UUID,
             role_id: uuid.UUID) -> TargetRole | None:
    return db.execute(
        select(TargetRole)
        .join(Project, TargetRole.project_id == Project.id)
        .where(TargetRole.id == role_id, _owned_project_filter(owner_id))
    ).scalar_one_or_none()


def create_role(db: Session, *, project_id: uuid.UUID,
                **fields) -> TargetRole:
    role = TargetRole(project_id=project_id, **fields)
    db.add(role)
    db.flush()
    return role


def role_name_taken(db: Session, project_id: uuid.UUID, name: str) -> bool:
    return (
        db.execute(
            select(TargetRole).where(
                TargetRole.project_id == project_id, TargetRole.name == name
            )
        ).scalar_one_or_none()
        is not None
    )


def delete_role(db: Session, role: TargetRole) -> None:
    db.delete(role)
    db.flush()


# ── Test identities ───────────────────────────────────────────────────────


def list_identities(db: Session, owner_id: uuid.UUID) -> list[TestIdentity]:
    """All identities across the owner's projects (the Users & Roles view)."""
    return list(
        db.execute(
            select(TestIdentity)
            .join(Project, TestIdentity.project_id == Project.id)
            .where(_owned_project_filter(owner_id))
            .order_by(TestIdentity.created_at.asc())
        ).scalars()
    )


def get_identity(db: Session, owner_id: uuid.UUID,
                 identity_id: uuid.UUID) -> TestIdentity | None:
    return db.execute(
        select(TestIdentity)
        .join(Project, TestIdentity.project_id == Project.id)
        .where(TestIdentity.id == identity_id, _owned_project_filter(owner_id))
    ).scalar_one_or_none()


def create_identity(db: Session, *, project_id: uuid.UUID,
                    **fields) -> TestIdentity:
    identity = TestIdentity(project_id=project_id, **fields)
    db.add(identity)
    db.flush()
    return identity


def delete_identity(db: Session, identity: TestIdentity) -> None:
    db.delete(identity)
    db.flush()


def role_in_use(db: Session, role_id: uuid.UUID) -> bool:
    return (
        db.execute(
            select(TestIdentity).where(TestIdentity.role_id == role_id).limit(1)
        ).scalar_one_or_none()
        is not None
    )
