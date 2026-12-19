"""Project and authorized-target data access.

Every read is scoped by owner_id; every target query is scoped through the
owning project. This is where IDOR protection lives.
"""

from __future__ import annotations

import uuid

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.project import AuthorizedTarget, Project


def list_projects(db: Session, owner_id: uuid.UUID) -> list[Project]:
    return list(
        db.execute(
            select(Project)
            .where(Project.owner_id == owner_id)
            .order_by(Project.created_at.desc())
        ).scalars()
    )


def get_project(db: Session, owner_id: uuid.UUID,
                project_id: uuid.UUID) -> Project | None:
    """Owner-scoped lookup: returns None for other users' projects (→ 404)."""
    return db.execute(
        select(Project).where(
            Project.id == project_id, Project.owner_id == owner_id
        )
    ).scalar_one_or_none()


def create_project(db: Session, *, owner_id: uuid.UUID, **fields) -> Project:
    project = Project(owner_id=owner_id, **fields)
    db.add(project)
    db.flush()
    return project


def delete_project(db: Session, project: Project) -> None:
    db.delete(project)
    db.flush()


# ── Authorized targets ────────────────────────────────────────────────────


def list_targets(db: Session, project_id: uuid.UUID) -> list[AuthorizedTarget]:
    return list(
        db.execute(
            select(AuthorizedTarget)
            .where(AuthorizedTarget.project_id == project_id)
            .order_by(AuthorizedTarget.created_at.asc())
        ).scalars()
    )


def get_target(db: Session, owner_id: uuid.UUID,
               target_id: uuid.UUID) -> AuthorizedTarget | None:
    return db.execute(
        select(AuthorizedTarget)
        .join(Project, AuthorizedTarget.project_id == Project.id)
        .where(AuthorizedTarget.id == target_id, Project.owner_id == owner_id)
    ).scalar_one_or_none()


def create_target(db: Session, *, project_id: uuid.UUID,
                  **fields) -> AuthorizedTarget:
    target = AuthorizedTarget(project_id=project_id, **fields)
    db.add(target)
    db.flush()
    return target


def delete_target(db: Session, target: AuthorizedTarget) -> None:
    db.delete(target)
    db.flush()
