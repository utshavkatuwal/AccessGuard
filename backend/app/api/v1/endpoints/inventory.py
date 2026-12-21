"""Endpoint inventory endpoints (Phase 3).

Server-side pagination and filtering — the browser never receives the
whole inventory. Ownership is verified on every route (404 for other
users' resources).
"""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Query, Response, status

from app.core.dependencies import CurrentUserDep, DbDep
from app.schemas.common import Page
from app.schemas.endpoint import (
    AuthFilter,
    EndpointCreate,
    EndpointInventorySummaryOut,
    EndpointOut,
    EndpointSummaryOut,
    EndpointUpdate,
    HttpMethod,
    SortField,
    SortOrder,
    SourceFilter,
)
from app.services import endpoint_service

router = APIRouter(tags=["endpoints"])


@router.get("/projects/{project_id}/endpoints",
            response_model=Page[EndpointSummaryOut])
def list_endpoints(
    project_id: uuid.UUID,
    user_id: CurrentUserDep,
    db: DbDep,
    q: str | None = Query(default=None, max_length=200,
                          description="Search path, summary, operationId"),
    method: HttpMethod | None = None,
    category: str | None = None,
    tag: str | None = None,
    auth: AuthFilter | None = None,
    source: SourceFilter | None = None,
    sort: SortField = "path",
    order: SortOrder = "asc",
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=25, ge=1, le=100, alias="pageSize"),
) -> Page[EndpointSummaryOut]:
    filters = {"q": q, "method": method, "category": category, "tag": tag,
               "auth": auth, "source": source}
    items, total = endpoint_service.list_endpoints(
        db, user_id, project_id, filters=filters, sort=sort, order=order,
        page=page, page_size=page_size)
    return Page[EndpointSummaryOut](
        items=[EndpointSummaryOut.model_validate(e) for e in items],
        total=total)


@router.post("/projects/{project_id}/endpoints",
             response_model=EndpointOut, status_code=status.HTTP_201_CREATED)
def create_endpoint(project_id: uuid.UUID, data: EndpointCreate,
                    user_id: CurrentUserDep, db: DbDep) -> EndpointOut:
    endpoint = endpoint_service.create_manual_endpoint(
        db, user_id, project_id, data)
    return EndpointOut.model_validate(endpoint)


# NOTE: /endpoints/summary must be registered before /endpoints/{endpoint_id}
# so the literal path wins over the path parameter.
@router.get("/endpoints/summary", response_model=EndpointInventorySummaryOut)
def endpoint_summary(user_id: CurrentUserDep,
                     db: DbDep) -> EndpointInventorySummaryOut:
    return EndpointInventorySummaryOut(
        **endpoint_service.inventory_summary(db, user_id))


@router.get("/endpoints/{endpoint_id}", response_model=EndpointOut)
def get_endpoint(endpoint_id: uuid.UUID, user_id: CurrentUserDep,
                 db: DbDep) -> EndpointOut:
    endpoint = endpoint_service.get_endpoint(db, user_id, endpoint_id)
    return EndpointOut.model_validate(endpoint)


@router.patch("/endpoints/{endpoint_id}", response_model=EndpointOut)
def update_endpoint(endpoint_id: uuid.UUID, data: EndpointUpdate,
                    user_id: CurrentUserDep, db: DbDep) -> EndpointOut:
    endpoint = endpoint_service.update_endpoint(
        db, user_id, endpoint_id, data)
    return EndpointOut.model_validate(endpoint)


@router.delete("/endpoints/{endpoint_id}",
               status_code=status.HTTP_204_NO_CONTENT)
def delete_endpoint(endpoint_id: uuid.UUID, user_id: CurrentUserDep,
                    db: DbDep) -> Response:
    endpoint_service.delete_endpoint(db, user_id, endpoint_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
