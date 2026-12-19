"""Test-identity endpoints (project-scoped create, owner-scoped list)."""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Response, status

from app.core.dependencies import CurrentUserDep, DbDep
from app.schemas.common import Page
from app.schemas.identity import TestIdentityCreate, TestIdentityOut, TestIdentityUpdate
from app.services import workspace_service

router = APIRouter(tags=["test-identities"])


@router.get("/test-identities", response_model=Page[TestIdentityOut])
def list_identities(user_id: CurrentUserDep, db: DbDep) -> Page[TestIdentityOut]:
    items = workspace_service.list_identities(db, user_id)
    return Page[TestIdentityOut](
        items=[TestIdentityOut.model_validate(i) for i in items],
        total=len(items),
    )


@router.post(
    "/projects/{project_id}/test-identities",
    response_model=TestIdentityOut,
    status_code=status.HTTP_201_CREATED,
)
def create_identity(project_id: uuid.UUID, data: TestIdentityCreate,
                    user_id: CurrentUserDep, db: DbDep) -> TestIdentityOut:
    identity = workspace_service.create_identity_for_project(
        db, user_id, project_id, data
    )
    return TestIdentityOut.model_validate(identity)


@router.patch(
    "/test-identities/{identity_id}", response_model=TestIdentityOut
)
def update_identity(identity_id: uuid.UUID, data: TestIdentityUpdate,
                    user_id: CurrentUserDep, db: DbDep) -> TestIdentityOut:
    identity = workspace_service.update_identity(
        db, user_id, identity_id, data
    )
    return TestIdentityOut.model_validate(identity)


@router.delete(
    "/test-identities/{identity_id}", status_code=status.HTTP_204_NO_CONTENT
)
def delete_identity(identity_id: uuid.UUID, user_id: CurrentUserDep,
                    db: DbDep) -> Response:
    workspace_service.delete_identity(db, user_id, identity_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
