"""Endpoint inventory data access (Phase 3).

Every read is scoped by owner_id through the owning project — this is
where IDOR protection lives for the endpoint inventory. Listing is always
paginated server-side so large inventories never load wholesale.
"""

from __future__ import annotations

import uuid
from typing import Any

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.models.endpoint import Endpoint
from app.models.project import Project

_SORT_COLUMNS = {
    "path": Endpoint.path,
    "method": Endpoint.method,
    "category": Endpoint.category,
    "summary": Endpoint.summary,
    "createdAt": Endpoint.created_at,
    "updatedAt": Endpoint.updated_at,
}


def get_endpoint(db: Session, owner_id: uuid.UUID,
                 endpoint_id: uuid.UUID) -> Endpoint | None:
    """Owner-scoped lookup: None for other users' endpoints (→ 404)."""
    return db.execute(
        select(Endpoint)
        .join(Project, Endpoint.project_id == Project.id)
        .where(Endpoint.id == endpoint_id, Project.owner_id == owner_id)
    ).scalar_one_or_none()


def find_operation(db: Session, project_id: uuid.UUID, method: str,
                   path: str) -> Endpoint | None:
    """Existing operation for duplicate detection during import."""
    return db.execute(
        select(Endpoint).where(
            Endpoint.project_id == project_id,
            Endpoint.method == method,
            Endpoint.path == path,
        )
    ).scalar_one_or_none()


def _filtered(owner_id: uuid.UUID, project_id: uuid.UUID,
              filters: dict[str, Any]):
    stmt = (
        select(Endpoint)
        .join(Project, Endpoint.project_id == Project.id)
        .where(Endpoint.project_id == project_id,
               Project.owner_id == owner_id)
    )
    if q := filters.get("q"):
        pattern = f"%{q.replace('%', r'\%').replace('_', r'\_')}%"
        stmt = stmt.where(or_(
            Endpoint.path.ilike(pattern, escape="\\"),
            Endpoint.summary.ilike(pattern, escape="\\"),
            Endpoint.operation_id.ilike(pattern, escape="\\"),
        ))
    if method := filters.get("method"):
        stmt = stmt.where(Endpoint.method == method)
    if category := filters.get("category"):
        stmt = stmt.where(Endpoint.category == category)
    if tag := filters.get("tag"):
        # JSONB containment: tags @> '["tag"]'
        stmt = stmt.where(Endpoint.tags.contains([tag]))
    if auth := filters.get("auth"):
        required_len = func.jsonb_array_length(Endpoint.security["required"])
        optional_len = func.jsonb_array_length(Endpoint.security["optional"])
        if auth == "required":
            stmt = stmt.where(required_len > 0)
        elif auth == "optional":
            stmt = stmt.where(required_len == 0, optional_len > 0)
        elif auth == "none":
            stmt = stmt.where(required_len == 0, optional_len == 0)
    if source := filters.get("source"):
        stmt = stmt.where(Endpoint.discovery_source == source)
    return stmt


def list_endpoints(db: Session, owner_id: uuid.UUID, project_id: uuid.UUID,
                   *, filters: dict[str, Any], sort: str, order: str,
                   page: int, page_size: int) -> tuple[list[Endpoint], int]:
    stmt = _filtered(owner_id, project_id, filters)
    total = db.execute(
        select(func.count()).select_from(stmt.subquery())
    ).scalar_one()
    column = _SORT_COLUMNS.get(sort, Endpoint.path)
    stmt = stmt.order_by(column.asc() if order == "asc" else column.desc(),
                         Endpoint.id.asc())
    stmt = stmt.offset((page - 1) * page_size).limit(page_size)
    return list(db.execute(stmt).scalars()), total


def list_project_endpoints(db: Session,
                           project_id: uuid.UUID) -> list[Endpoint]:
    """All endpoints of one project (used by the import diff)."""
    return list(
        db.execute(
            select(Endpoint)
            .where(Endpoint.project_id == project_id)
            .order_by(Endpoint.method, Endpoint.path)
        ).scalars()
    )


def create_endpoint(db: Session, *, project_id: uuid.UUID,
                    **fields) -> Endpoint:
    endpoint = Endpoint(project_id=project_id, **fields)
    db.add(endpoint)
    db.flush()
    return endpoint


def apply_updates(db: Session, endpoint: Endpoint,
                  values: dict[str, Any]) -> None:
    for key, value in values.items():
        setattr(endpoint, key, value)
    db.flush()


def delete_endpoint(db: Session, endpoint: Endpoint) -> None:
    db.delete(endpoint)
    db.flush()


def inventory_summary(db: Session,
                      owner_id: uuid.UUID) -> dict[str, Any]:
    """Owner-wide counts only — aggregated in SQL, no rows transferred."""

    def _counts(column) -> dict[str, int]:
        rows = db.execute(
            select(column, func.count())
            .join(Project, Endpoint.project_id == Project.id)
            .where(Project.owner_id == owner_id)
            .group_by(column)
        ).all()
        return {str(key): count for key, count in rows}

    by_method = _counts(Endpoint.method)
    by_category = _counts(Endpoint.category)
    return {"total": sum(by_method.values()), "by_method": by_method,
            "by_category": by_category}
