"""Test-run endpoints — enqueue, read, cancel. Execution happens in the
separate worker process (app.bac.worker), never in these handlers."""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Query, status

from app.core.dependencies import CurrentUserDep, DbDep
from app.schemas.bac import CaseOut, RunCreate, RunDetailOut, RunOut
from app.schemas.common import Page
from app.services import bac_service

router = APIRouter(tags=["test-runs"])


@router.get("/test-runs", response_model=Page[RunOut])
def list_runs(
    user_id: CurrentUserDep, db: DbDep,
    project_id: uuid.UUID | None = Query(default=None),
) -> Page[RunOut]:
    items = bac_service.list_runs(db, user_id, project_id)
    return Page[RunOut](
        items=[RunOut.model_validate(r) for r in items],
        total=len(items),
    )


@router.post(
    "/projects/{project_id}/test-runs",
    response_model=RunOut,
    status_code=status.HTTP_201_CREATED,
)
def create_run(project_id: uuid.UUID, data: RunCreate,
               user_id: CurrentUserDep, db: DbDep) -> RunOut:
    # Validation (authz/scope/config) happens here; the run is only
    # enqueued as "pending" — the worker executes it out-of-process.
    run = bac_service.create_run(db, user_id, project_id, data)
    return RunOut.model_validate(run)


@router.get("/test-runs/{run_id}", response_model=RunDetailOut)
def get_run(run_id: uuid.UUID, user_id: CurrentUserDep,
            db: DbDep) -> RunDetailOut:
    run = bac_service.get_run(db, user_id, run_id)
    cases = bac_service.run_cases(db, run.id)
    detail = RunDetailOut.model_validate(run)
    detail.cases = [CaseOut.model_validate(c) for c in cases]
    return detail


@router.post("/test-runs/{run_id}/cancel", response_model=RunOut)
def cancel_run(run_id: uuid.UUID, user_id: CurrentUserDep,
               db: DbDep) -> RunOut:
    run = bac_service.cancel_run(db, user_id, run_id)
    return RunOut.model_validate(run)
