"""Test-identity and target-role business logic (owner-scoped)."""

from __future__ import annotations

import uuid

from sqlalchemy.orm import Session

from app.core.errors import ConflictError, NotFoundError, ValidationError
from app.models.identity import TestIdentity
from app.models.role import TargetRole
from app.repositories import audit_repo, project_repo, workspace_repo
from app.schemas.identity import TestIdentityCreate, TestIdentityUpdate
from app.schemas.role import RoleCreate, RoleUpdate


def _require_role(db: Session, owner_id: uuid.UUID,
                  role_id: uuid.UUID) -> TargetRole:
    role = workspace_repo.get_role(db, owner_id, role_id)
    if role is None:
        raise NotFoundError("Role not found.")
    return role


def _require_identity(db: Session, owner_id: uuid.UUID,
                      identity_id: uuid.UUID) -> TestIdentity:
    identity = workspace_repo.get_identity(db, owner_id, identity_id)
    if identity is None:
        raise NotFoundError("Identity not found.")
    return identity


# ── Roles ─────────────────────────────────────────────────────────────────


def list_roles(db: Session, owner_id: uuid.UUID) -> list[TargetRole]:
    return workspace_repo.list_roles_for_owner(db, owner_id)


def create_role(db: Session, owner_id: uuid.UUID, project_id: uuid.UUID,
                data: RoleCreate) -> TargetRole:
    if project_repo.get_project(db, owner_id, project_id) is None:
        raise NotFoundError("Project not found.")
    if workspace_repo.role_name_taken(db, project_id, data.name):
        raise ConflictError(
            "role_name_taken", "A role with that name already exists "
            "in this project."
        )
    role = workspace_repo.create_role(
        db, project_id=project_id, **data.model_dump()
    )
    audit_repo.record(
        db, user_id=owner_id, action="role.create", entity_type="role",
        entity_id=str(role.id), payload={"name": role.name},
    )
    return role


def update_role(db: Session, owner_id: uuid.UUID, role_id: uuid.UUID,
                data: RoleUpdate) -> TargetRole:
    role = _require_role(db, owner_id, role_id)
    changes = data.model_dump(exclude_unset=True)
    new_name = changes.get("name")
    if new_name and workspace_repo.role_name_taken(
        db, role.project_id, new_name
    ) and new_name != role.name:
        raise ConflictError(
            "role_name_taken", "A role with that name already exists "
            "in this project."
        )
    for field, value in changes.items():
        if value is not None:
            setattr(role, field, value)
    db.flush()
    audit_repo.record(
        db, user_id=owner_id, action="role.update", entity_type="role",
        entity_id=str(role.id), payload={"fields": sorted(changes)},
    )
    return role


def delete_role(db: Session, owner_id: uuid.UUID, role_id: uuid.UUID) -> None:
    role = _require_role(db, owner_id, role_id)
    if workspace_repo.role_in_use(db, role_id):
        raise ConflictError(
            "role_in_use",
            "This role is assigned to at least one test identity. "
            "Reassign those identities first.",
        )
    workspace_repo.delete_role(db, role)
    audit_repo.record(
        db, user_id=owner_id, action="role.delete", entity_type="role",
        entity_id=str(role_id), payload={"name": role.name},
    )


# ── Test identities ───────────────────────────────────────────────────────


def list_identities(db: Session, owner_id: uuid.UUID) -> list[TestIdentity]:
    return workspace_repo.list_identities(db, owner_id)


def create_identity_for_project(
    db: Session, owner_id: uuid.UUID, project_id: uuid.UUID,
    data: TestIdentityCreate,
) -> TestIdentity:
    if project_repo.get_project(db, owner_id, project_id) is None:
        raise NotFoundError("Project not found.")
    role = workspace_repo.get_role(db, owner_id, data.role_id)
    if role is None or role.project_id != project_id:
        raise ValidationError("Select a role from this project's role list.")
    identity = workspace_repo.create_identity(
        db,
        project_id=project_id,
        name=data.name,
        email=data.email.lower(),
        subject_identifier=data.subject_identifier,
        role_id=data.role_id,
        auth_header_type=data.auth_header_type,
        notes=data.notes,
    )
    audit_repo.record(
        db, user_id=owner_id, action="identity.create",
        entity_type="test_identity", entity_id=str(identity.id),
        payload={"projectId": str(project_id), "name": identity.name},
    )
    return identity


def update_identity(db: Session, owner_id: uuid.UUID, identity_id: uuid.UUID,
                    data: TestIdentityUpdate) -> TestIdentity:
    identity = _require_identity(db, owner_id, identity_id)
    changes = data.model_dump(exclude_unset=True)
    if "role_id" in changes and changes["role_id"] is not None:
        role = workspace_repo.get_role(db, owner_id, changes["role_id"])
        if role is None or role.project_id != identity.project_id:
            raise ValidationError(
                "Select a role from this project's role list."
            )
    if "email" in changes and changes["email"]:
        changes["email"] = changes["email"].lower()
    for field, value in changes.items():
        if value is not None:
            setattr(identity, field, value)
    db.flush()
    audit_repo.record(
        db, user_id=owner_id, action="identity.update",
        entity_type="test_identity", entity_id=str(identity.id),
        payload={"fields": sorted(changes)},
    )
    return identity


def delete_identity(db: Session, owner_id: uuid.UUID,
                    identity_id: uuid.UUID) -> None:
    identity = _require_identity(db, owner_id, identity_id)
    workspace_repo.delete_identity(db, identity)
    audit_repo.record(
        db, user_id=owner_id, action="identity.delete",
        entity_type="test_identity", entity_id=str(identity_id),
        payload={"name": identity.name},
    )
