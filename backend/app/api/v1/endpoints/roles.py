"""Target-application role endpoints (per project)."""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Response, status

from app.core.dependencies import CurrentUserDep, DbDep
from app.schemas.common import Page
from app.schemas.role import RoleCreate, RoleOut, RoleUpdate
from app.services import workspace_service

router = APIRouter(tags=["roles"])


@router.get("/roles", response_model=Page[RoleOut])
def list_roles(user_id: CurrentUserDep, db: DbDep) -> Page[RoleOut]:
    items = workspace_service.list_roles(db, user_id)
    return Page[RoleOut](
        items=[RoleOut.model_validate(r) for r in items], total=len(items)
    )


@router.post(
    "/projects/{project_id}/roles", response_model=RoleOut,
    status_code=status.HTTP_201_CREATED,
)
def create_role(project_id: uuid.UUID, data: RoleCreate,
                user_id: CurrentUserDep, db: DbDep) -> RoleOut:
    role = workspace_service.create_role(db, user_id, project_id, data)
    return RoleOut.model_validate(role)


@router.patch("/roles/{role_id}", response_model=RoleOut)
def update_role(role_id: uuid.UUID, data: RoleUpdate,
                user_id: CurrentUserDep, db: DbDep) -> RoleOut:
    role = workspace_service.update_role(db, user_id, role_id, data)
    return RoleOut.model_validate(role)


@router.delete("/roles/{role_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_role(role_id: uuid.UUID, user_id: CurrentUserDep,
                db: DbDep) -> Response:
    workspace_service.delete_role(db, user_id, role_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
