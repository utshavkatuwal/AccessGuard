"""Project and authorized-target business logic.

All functions take the authenticated owner's id and enforce ownership —
the service layer never trusts ids coming from the client.
"""

from __future__ import annotations

import uuid

from sqlalchemy.orm import Session

from app.core.errors import NotFoundError, ValidationError
from app.models.project import AuthorizedTarget, Project
from app.repositories import audit_repo, project_repo, workspace_repo
from app.schemas.project import ProjectCreate, ProjectUpdate
from app.schemas.target import TargetCreate, TargetUpdate

# Standard target-application role templates seeded at project creation.
# These describe the application UNDER TEST — not AccessGuard permissions.
ROLE_TEMPLATES = [
    {
        "name": "Standard Member",
        "privilege_level": "Standard",
        "description": "Regular authenticated user of the target application.",
        "permissions_summary": "Read and write own resources; no administration.",
    },
    {
        "name": "Read-Only Auditor",
        "privilege_level": "Low",
        "description": "Read-only observer used for privilege comparisons.",
        "permissions_summary": "Read-only access to shared resources.",
    },
    {
        "name": "Administrator",
        "privilege_level": "Admin",
        "description": "Full administrative access to the target application.",
        "permissions_summary": "Manage users, settings, and all resources.",
    },
]


def _require_project(db: Session, owner_id: uuid.UUID,
                     project_id: uuid.UUID) -> Project:
    project = project_repo.get_project(db, owner_id, project_id)
    if project is None:
        raise NotFoundError("Project not found.")
    return project


# ── Projects ──────────────────────────────────────────────────────────────


def list_projects(db: Session, owner_id: uuid.UUID) -> list[Project]:
    return project_repo.list_projects(db, owner_id)


def get_project(db: Session, owner_id: uuid.UUID,
                project_id: uuid.UUID) -> Project:
    return _require_project(db, owner_id, project_id)


def create_project(db: Session, owner_id: uuid.UUID,
                   data: ProjectCreate) -> Project:
    project = project_repo.create_project(
        db,
        owner_id=owner_id,
        name=data.name,
        description=data.description,
        target_url=data.target_url,
        environment=data.environment,
        scope_summary=data.scope_summary,
    )
    for template in ROLE_TEMPLATES:
        workspace_repo.create_role(db, project_id=project.id, **template)
    audit_repo.record(
        db, user_id=owner_id, action="project.create", entity_type="project",
        entity_id=str(project.id), payload={"name": project.name},
    )
    return project


def update_project(db: Session, owner_id: uuid.UUID, project_id: uuid.UUID,
                   data: ProjectUpdate) -> Project:
    project = _require_project(db, owner_id, project_id)
    changes = data.model_dump(exclude_unset=True)
    if "target_url" in changes and changes["target_url"] is None:
        project.target_url = None
    for field, value in changes.items():
        if value is not None:
            setattr(project, field, value)
    db.flush()
    audit_repo.record(
        db, user_id=owner_id, action="project.update", entity_type="project",
        entity_id=str(project.id), payload={"fields": sorted(changes)},
    )
    return project


def delete_project(db: Session, owner_id: uuid.UUID,
                   project_id: uuid.UUID) -> None:
    project = _require_project(db, owner_id, project_id)
    project_repo.delete_project(db, project)
    audit_repo.record(
        db, user_id=owner_id, action="project.delete", entity_type="project",
        entity_id=str(project_id), payload={"name": project.name},
    )


# ── Authorized targets ────────────────────────────────────────────────────


def list_targets(db: Session, owner_id: uuid.UUID,
                 project_id: uuid.UUID) -> list[AuthorizedTarget]:
    _require_project(db, owner_id, project_id)
    return project_repo.list_targets(db, project_id)


def create_target(db: Session, owner_id: uuid.UUID, project_id: uuid.UUID,
                  data: TargetCreate) -> AuthorizedTarget:
    _require_project(db, owner_id, project_id)
    target = project_repo.create_target(
        db, project_id=project_id, **data.model_dump()
    )
    audit_repo.record(
        db, user_id=owner_id, action="target.create", entity_type="target",
        entity_id=str(target.id),
        payload={"projectId": str(project_id), "baseUrl": target.base_url},
    )
    return target


def update_target(db: Session, owner_id: uuid.UUID, target_id: uuid.UUID,
                  data: TargetUpdate) -> AuthorizedTarget:
    target = project_repo.get_target(db, owner_id, target_id)
    if target is None:
        raise NotFoundError("Target not found.")
    changes = data.model_dump(exclude_unset=True)
    for field, value in changes.items():
        if value is not None:
            setattr(target, field, value)
    db.flush()
    audit_repo.record(
        db, user_id=owner_id, action="target.update", entity_type="target",
        entity_id=str(target.id), payload={"fields": sorted(changes)},
    )
    return target


def delete_target(db: Session, owner_id: uuid.UUID,
                  target_id: uuid.UUID) -> None:
    target = project_repo.get_target(db, owner_id, target_id)
    if target is None:
        raise NotFoundError("Target not found.")
    project_repo.delete_target(db, target)
    audit_repo.record(
        db, user_id=owner_id, action="target.delete", entity_type="target",
        entity_id=str(target_id), payload={"baseUrl": target.base_url},
    )


def upsert_project_target(db: Session, owner_id: uuid.UUID,
                          project_id: uuid.UUID, data: TargetCreate
                          ) -> AuthorizedTarget:
    """TestConfiguration saves one target per project: update if present."""
    _require_project(db, owner_id, project_id)
    existing = project_repo.list_targets(db, project_id)
    if existing:
        first = existing[0]
        # exclude_unset: a payload that omits local_target_approved must
        # not silently revoke an explicit local-target approval.
        for field, value in data.model_dump(exclude_unset=True).items():
            setattr(first, field, value)
        db.flush()
        audit_repo.record(
            db, user_id=owner_id, action="target.update",
            entity_type="target", entity_id=str(first.id),
            payload={"projectId": str(project_id), "baseUrl": first.base_url},
        )
        return first
    return create_target(db, owner_id, project_id, data)


def require_valid_url(url: str) -> None:
    if not url.lower().startswith(("http://", "https://")):
        raise ValidationError("URL must start with http:// or https://")
