"""Project CRUD endpoints (owner-scoped)."""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Response, status

from app.core.dependencies import CurrentUserDep, DbDep
from app.schemas.common import Page
from app.schemas.project import ProjectCreate, ProjectOut, ProjectUpdate
from app.services import project_service

router = APIRouter(prefix="/projects", tags=["projects"])


@router.get("", response_model=Page[ProjectOut])
def list_projects(user_id: CurrentUserDep, db: DbDep) -> Page[ProjectOut]:
    items = project_service.list_projects(db, user_id)
    return Page[ProjectOut](
        items=[ProjectOut.model_validate(p) for p in items], total=len(items)
    )


@router.post("", response_model=ProjectOut, status_code=status.HTTP_201_CREATED)
def create_project(data: ProjectCreate, user_id: CurrentUserDep,
                   db: DbDep) -> ProjectOut:
    project = project_service.create_project(db, user_id, data)
    return ProjectOut.model_validate(project)


@router.get("/{project_id}", response_model=ProjectOut)
def get_project(project_id: uuid.UUID, user_id: CurrentUserDep,
                db: DbDep) -> ProjectOut:
    project = project_service.get_project(db, user_id, project_id)
    return ProjectOut.model_validate(project)


@router.patch("/{project_id}", response_model=ProjectOut)
def update_project(project_id: uuid.UUID, data: ProjectUpdate,
                   user_id: CurrentUserDep, db: DbDep) -> ProjectOut:
    project = project_service.update_project(db, user_id, project_id, data)
    return ProjectOut.model_validate(project)


@router.delete("/{project_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_project(project_id: uuid.UUID, user_id: CurrentUserDep,
                   db: DbDep) -> Response:
    project_service.delete_project(db, user_id, project_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
