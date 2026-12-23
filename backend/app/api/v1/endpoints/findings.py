"""Finding endpoints — read, drill into evidence, change status."""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Query

from app.core.dependencies import CurrentUserDep, DbDep
from app.schemas.bac import FindingOut, FindingStatusUpdate
from app.schemas.common import Page
from app.services import bac_service

router = APIRouter(tags=["findings"])


@router.get("/findings", response_model=Page[FindingOut])
def list_findings(
    user_id: CurrentUserDep, db: DbDep,
    project_id: uuid.UUID | None = Query(default=None),
    status_filter: str | None = Query(default=None, alias="status"),
) -> Page[FindingOut]:
    items = bac_service.list_findings(db, user_id, project_id, status_filter)
    return Page[FindingOut](
        items=[FindingOut.model_validate(f) for f in items],
        total=len(items),
    )


@router.get("/findings/{finding_id}", response_model=FindingOut)
def get_finding(finding_id: uuid.UUID, user_id: CurrentUserDep,
                db: DbDep) -> FindingOut:
    finding = bac_service.get_finding(db, user_id, finding_id)
    return FindingOut.model_validate(finding)


@router.patch("/findings/{finding_id}", response_model=FindingOut)
def update_finding(finding_id: uuid.UUID, data: FindingStatusUpdate,
                   user_id: CurrentUserDep, db: DbDep) -> FindingOut:
    finding = bac_service.update_finding_status(
        db, user_id, finding_id, data.status, data.note
    )
    return FindingOut.model_validate(finding)
