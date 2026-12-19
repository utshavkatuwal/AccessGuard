"""Authorized-target endpoints (project-scoped, owner-enforced).

Phase 2 stores configuration only — no HTTP request is ever made to these
URLs by this API.
"""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Response, status

from app.core.dependencies import CurrentUserDep, DbDep
from app.schemas.common import Page
from app.schemas.target import TargetCreate, TargetOut, TargetUpdate
from app.services import project_service

router = APIRouter(tags=["targets"])


@router.get(
    "/projects/{project_id}/targets", response_model=Page[TargetOut]
)
def list_targets(project_id: uuid.UUID, user_id: CurrentUserDep,
                 db: DbDep) -> Page[TargetOut]:
    items = project_service.list_targets(db, user_id, project_id)
    return Page[TargetOut](
        items=[TargetOut.model_validate(t) for t in items], total=len(items)
    )


@router.post(
    "/projects/{project_id}/targets", response_model=TargetOut,
    status_code=status.HTTP_201_CREATED,
)
def create_target(project_id: uuid.UUID, data: TargetCreate,
                  user_id: CurrentUserDep, db: DbDep) -> TargetOut:
    target = project_service.create_target(db, user_id, project_id, data)
    return TargetOut.model_validate(target)


@router.put(
    "/projects/{project_id}/target", response_model=TargetOut
)
def upsert_target(project_id: uuid.UUID, data: TargetCreate,
                  user_id: CurrentUserDep, db: DbDep) -> TargetOut:
    """TestConfiguration saves a single target per project."""
    target = project_service.upsert_project_target(db, user_id, project_id, data)
    return TargetOut.model_validate(target)


@router.patch("/targets/{target_id}", response_model=TargetOut)
def update_target(target_id: uuid.UUID, data: TargetUpdate,
                  user_id: CurrentUserDep, db: DbDep) -> TargetOut:
    target = project_service.update_target(db, user_id, target_id, data)
    return TargetOut.model_validate(target)


@router.delete("/targets/{target_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_target(target_id: uuid.UUID, user_id: CurrentUserDep,
                  db: DbDep) -> Response:
    project_service.delete_target(db, user_id, target_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
