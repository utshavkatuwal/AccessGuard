"""Resource-ownership endpoints (explicit owner declarations)."""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Response, status

from app.core.dependencies import CurrentUserDep, DbDep
from app.schemas.bac import OwnershipCreate, OwnershipOut, OwnershipUpdate
from app.schemas.common import Page
from app.services import bac_service

router = APIRouter(tags=["ownership"])


@router.get(
    "/projects/{project_id}/resource-ownership",
    response_model=Page[OwnershipOut],
)
def list_ownerships(project_id: uuid.UUID, user_id: CurrentUserDep,
                    db: DbDep) -> Page[OwnershipOut]:
    items = bac_service.list_ownerships(db, user_id, project_id)
    return Page[OwnershipOut](
        items=[OwnershipOut.model_validate(i) for i in items],
        total=len(items),
    )


@router.post(
    "/projects/{project_id}/resource-ownership",
    response_model=OwnershipOut,
    status_code=status.HTTP_201_CREATED,
)
def create_ownership(project_id: uuid.UUID, data: OwnershipCreate,
                     user_id: CurrentUserDep, db: DbDep) -> OwnershipOut:
    record = bac_service.create_ownership(db, user_id, project_id, data)
    return OwnershipOut.model_validate(record)


@router.patch(
    "/resource-ownership/{record_id}", response_model=OwnershipOut
)
def update_ownership(record_id: uuid.UUID, data: OwnershipUpdate,
                     user_id: CurrentUserDep, db: DbDep) -> OwnershipOut:
    record = bac_service.update_ownership(db, user_id, record_id, data)
    return OwnershipOut.model_validate(record)


@router.delete(
    "/resource-ownership/{record_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
def delete_ownership(record_id: uuid.UUID, user_id: CurrentUserDep,
                     db: DbDep) -> Response:
    bac_service.delete_ownership(db, user_id, record_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
