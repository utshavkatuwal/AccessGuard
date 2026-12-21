"""API specification data access (Phase 3).

Every read is scoped through the owning project. This is where IDOR
protection lives for specification history.
"""

from __future__ import annotations

import uuid

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models.endpoint import Endpoint
from app.models.project import Project
from app.models.specification import ApiSpecification


def get_specification(db: Session, owner_id: uuid.UUID,
                      specification_id: uuid.UUID) -> ApiSpecification | None:
    """Owner-scoped lookup: None for other users' specs (→ 404)."""
    return db.execute(
        select(ApiSpecification)
        .join(Project, ApiSpecification.project_id == Project.id)
        .where(ApiSpecification.id == specification_id,
               Project.owner_id == owner_id)
    ).scalar_one_or_none()


def list_specifications(db: Session, owner_id: uuid.UUID,
                        project_id: uuid.UUID) -> list[ApiSpecification]:
    """Import history for one project, newest first, with live endpoint
    counts (endpoints survive spec deletion via SET NULL)."""
    rows = db.execute(
        select(ApiSpecification, func.count(Endpoint.id).label("endpoint_count"))
        .join(Project, ApiSpecification.project_id == Project.id)
        .outerjoin(Endpoint, Endpoint.specification_id == ApiSpecification.id)
        .where(ApiSpecification.project_id == project_id,
               Project.owner_id == owner_id)
        .group_by(ApiSpecification.id)
        .order_by(ApiSpecification.imported_at.desc())
    ).all()
    for spec, count in rows:
        spec.endpoint_count = count  # transient attribute, not a column
    return [spec for spec, _ in rows]


def find_by_content_hash(db: Session, project_id: uuid.UUID,
                         content_hash: str) -> ApiSpecification | None:
    """Most recent import with identical content (duplicate detection)."""
    return db.execute(
        select(ApiSpecification)
        .where(ApiSpecification.project_id == project_id,
               ApiSpecification.content_hash == content_hash)
        .order_by(ApiSpecification.imported_at.desc())
        .limit(1)
    ).scalar_one_or_none()


def create_specification(db: Session, *, project_id: uuid.UUID,
                         created_by: uuid.UUID,
                         **fields) -> ApiSpecification:
    spec = ApiSpecification(project_id=project_id, created_by=created_by,
                            **fields)
    db.add(spec)
    db.flush()
    return spec


def delete_specification(db: Session, spec: ApiSpecification) -> None:
    # endpoints.specification_id is SET NULL at the database level —
    # deleting a specification never deletes inventory.
    db.delete(spec)
    db.flush()
