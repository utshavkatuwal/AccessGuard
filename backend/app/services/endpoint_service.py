"""Endpoint inventory service (Phase 3).

Owner-scoped reads, metadata-only updates (method/path are identity and
never editable), manual creation with duplicate protection, and SQL-side
aggregates for the dashboard.
"""

from __future__ import annotations

import uuid
from typing import Any

from sqlalchemy.orm import Session

from app.core.errors import ConflictError, NotFoundError
from app.core.openapi_parser import classify_operation
from app.repositories import audit_repo, endpoint_repo, project_repo
from app.schemas.endpoint import EndpointCreate, EndpointUpdate


def _require_project(db: Session, owner_id: uuid.UUID,
                     project_id: uuid.UUID):
    project = project_repo.get_project(db, owner_id, project_id)
    if project is None:
        raise NotFoundError("Project not found.")
    return project


def _require_endpoint(db: Session, owner_id: uuid.UUID,
                      endpoint_id: uuid.UUID):
    endpoint = endpoint_repo.get_endpoint(db, owner_id, endpoint_id)
    if endpoint is None:
        raise NotFoundError("Endpoint not found.")
    return endpoint


def list_endpoints(db: Session, owner_id: uuid.UUID, project_id: uuid.UUID,
                   *, filters: dict[str, Any], sort: str, order: str,
                   page: int, page_size: int) -> tuple[list, int]:
    _require_project(db, owner_id, project_id)
    return endpoint_repo.list_endpoints(
        db, owner_id, project_id, filters=filters, sort=sort, order=order,
        page=page, page_size=page_size)


def get_endpoint(db: Session, owner_id: uuid.UUID, endpoint_id: uuid.UUID):
    return _require_endpoint(db, owner_id, endpoint_id)


def create_manual_endpoint(db: Session, owner_id: uuid.UUID,
                           project_id: uuid.UUID,
                           data: EndpointCreate):
    _require_project(db, owner_id, project_id)
    if endpoint_repo.find_operation(db, project_id, data.method,
                                    data.path) is not None:
        raise ConflictError(
            "endpoint_exists",
            "An endpoint with this method and path already exists "
            "in this project.")
    category = data.category or classify_operation(
        data.method, data.path, data.operation_id, data.tags)
    endpoint = endpoint_repo.create_endpoint(
        db,
        project_id=project_id,
        specification_id=None,
        method=data.method,
        path=data.path,
        operation_id=data.operation_id,
        summary=data.summary,
        description=data.description,
        category=category,
        tags=data.tags,
        security={"required": [], "optional": [], "inherited": False},
        parameters=[],
        request_body=None,
        responses={},
        deprecated=False,
        discovery_source="manual",
    )
    audit_repo.record(
        db, user_id=owner_id, action="endpoint_created",
        entity_type="endpoint", entity_id=endpoint.id,
        payload={"method": endpoint.method, "path": endpoint.path})
    return endpoint


def update_endpoint(db: Session, owner_id: uuid.UUID,
                    endpoint_id: uuid.UUID, data: EndpointUpdate):
    endpoint = _require_endpoint(db, owner_id, endpoint_id)
    changes = data.model_dump(exclude_unset=True, exclude_none=True)
    if not changes:
        return endpoint
    # category is pre-validated against the allowed set by the schema.
    endpoint_repo.apply_updates(db, endpoint, changes)
    audit_repo.record(
        db, user_id=owner_id, action="endpoint_updated",
        entity_type="endpoint", entity_id=endpoint.id,
        payload={"fields": sorted(changes)})
    return endpoint


def delete_endpoint(db: Session, owner_id: uuid.UUID,
                    endpoint_id: uuid.UUID) -> None:
    endpoint = _require_endpoint(db, owner_id, endpoint_id)
    audit_repo.record(
        db, user_id=owner_id, action="endpoint_deleted",
        entity_type="endpoint", entity_id=endpoint.id,
        payload={"method": endpoint.method, "path": endpoint.path})
    endpoint_repo.delete_endpoint(db, endpoint)


def inventory_summary(db: Session, owner_id: uuid.UUID) -> dict[str, Any]:
    return endpoint_repo.inventory_summary(db, owner_id)
