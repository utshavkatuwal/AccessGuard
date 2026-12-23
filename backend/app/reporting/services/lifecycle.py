"""Finding remediation workflow (Phase 5): history, assignment, notes.

Every mutation appends one finding_status_history row (event_type
status_change | assignment | severity | note | correlation | retest) with
the acting user and timestamp. Nothing here ever rewrites execution
evidence — evidence rows and finding.evidence snapshots stay as the
engine produced them.
"""

from __future__ import annotations

import uuid

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.errors import NotFoundError, ValidationError
from app.models.finding import Finding
from app.models.finding_workflow import FindingStatusHistory
from app.models.project import Project
from app.models.user import User
from app.repositories import audit_repo
from app.reporting.schemas import (
    FindingAssignIn,
    FindingNoteIn,
    SeverityOverrideIn,
)
from app.reporting.services.severity import apply_severity_override
from app.services import bac_service


def _require_project(db: Session, owner_id: uuid.UUID,
                     project_id: uuid.UUID) -> Project:
    project = db.execute(
        select(Project).where(Project.id == project_id,
                              Project.owner_id == owner_id)
    ).scalars().first()
    if project is None:
        raise NotFoundError("Project not found.")
    return project


def list_history(db: Session, owner_id: uuid.UUID,
                 finding_id: uuid.UUID) -> list[FindingStatusHistory]:
    """Newest-first workflow history (owner-scoped via the finding)."""
    bac_service.get_finding(db, owner_id, finding_id)
    return list(db.execute(
        select(FindingStatusHistory)
        .where(FindingStatusHistory.finding_id == finding_id)
        .order_by(FindingStatusHistory.created_at.desc())
    ).scalars())


def assign(db: Session, owner_id: uuid.UUID, finding_id: uuid.UUID,
           data: FindingAssignIn) -> Finding:
    finding = bac_service.get_finding(db, owner_id, finding_id)
    if data.assignee_id is not None:
        # Single-actor RBAC (documented): only the project owner can be
        # an assignee. Anything else is a validation error, not a 500.
        project = db.get(Project, finding.project_id)
        if project is None or data.assignee_id != project.owner_id:
            raise ValidationError(
                "Findings can only be assigned to the project owner."
            )
    previous = finding.assigned_to
    if previous == data.assignee_id:
        return finding
    finding.assigned_to = data.assignee_id
    db.flush()
    db.add(FindingStatusHistory(
        finding_id=finding.id,
        event_type="assignment",
        previous_status=finding.status,
        new_status=finding.status,
        user_id=owner_id,
        detail={
            "previousAssignee": str(previous) if previous else None,
            "assignee": str(data.assignee_id) if data.assignee_id else None,
        },
    ))
    audit_repo.record(
        db, user_id=owner_id, action="finding.assign",
        entity_type="finding", entity_id=str(finding.id),
        payload={
            "assignee": str(data.assignee_id) if data.assignee_id else None,
        },
    )
    db.flush()
    return finding


def add_note(db: Session, owner_id: uuid.UUID, finding_id: uuid.UUID,
             data: FindingNoteIn) -> FindingStatusHistory:
    finding = bac_service.get_finding(db, owner_id, finding_id)
    event = FindingStatusHistory(
        finding_id=finding.id,
        event_type="note",
        previous_status=finding.status,
        new_status=finding.status,
        user_id=owner_id,
        detail={"note": data.note.strip()},
    )
    db.add(event)
    audit_repo.record(
        db, user_id=owner_id, action="finding.note",
        entity_type="finding", entity_id=str(finding.id),
        payload={"note": data.note.strip()[:200]},
    )
    db.flush()
    return event


def set_business_impact(db: Session, owner_id: uuid.UUID,
                        finding_id: uuid.UUID,
                        business_impact: str) -> Finding:
    """User-authored impact context; empty string means 'unavailable'."""
    finding = bac_service.get_finding(db, owner_id, finding_id)
    finding.business_impact = business_impact.strip()
    db.flush()
    db.add(FindingStatusHistory(
        finding_id=finding.id,
        event_type="note",
        previous_status=finding.status,
        new_status=finding.status,
        user_id=owner_id,
        detail={"businessImpactUpdated": True},
    ))
    audit_repo.record(
        db, user_id=owner_id, action="finding.business_impact",
        entity_type="finding", entity_id=str(finding.id),
        payload={"length": len(finding.business_impact)},
    )
    db.flush()
    return finding


def override_severity(db: Session, owner_id: uuid.UUID,
                      finding_id: uuid.UUID,
                      data: SeverityOverrideIn) -> Finding:
    finding = bac_service.get_finding(db, owner_id, finding_id)
    user = db.get(User, owner_id)
    if user is None:
        raise NotFoundError("User not found.")
    apply_severity_override(
        db, finding=finding, user=user,
        severity=data.severity, justification=data.justification,
    )
    audit_repo.record(
        db, user_id=owner_id, action="finding.severity_override",
        entity_type="finding", entity_id=str(finding.id),
        payload={
            "severity": data.severity,
            "justification": data.justification[:200],
        },
    )
    db.flush()
    return finding
