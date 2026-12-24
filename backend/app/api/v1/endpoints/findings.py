"""Finding endpoints — read, workflow (status/assign/notes/severity),
correlation review, and retesting (Phase 5).

Every route is owner-scoped: a finding outside the caller's projects
returns 404 (never 403), so foreign resources are indistinguishable from
missing ones.
"""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Query

from app.core.dependencies import CurrentUserDep, DbDep
from app.reporting.schemas import (
    CorrelationCandidateOut,
    CorrelationDecisionIn,
    CorrelationDecisionOut,
    FindingAssignIn,
    FindingDetailIn,
    FindingNoteIn,
    FindingHistoryEventOut,
    RetestOut,
    SeverityOverrideIn,
)
from app.reporting.services import correlation, lifecycle, retest
from app.schemas.bac import FindingOut, FindingStatusUpdate
from app.schemas.common import Page
from app.services import bac_service

router = APIRouter(tags=["findings"])


def _history_out(row, db=None) -> FindingHistoryEventOut:
    username = None
    if db is not None and row.user_id is not None:
        from app.models.user import User

        user = db.get(User, row.user_id)
        username = user.username if user else None
    return FindingHistoryEventOut(
        id=row.id,
        finding_id=row.finding_id,
        event_type=row.event_type,
        previous_status=row.previous_status,
        new_status=row.new_status,
        user_id=row.user_id,
        username=username,
        detail=row.detail or {},
        created_at=row.created_at,
    )


def _retest_out(record) -> RetestOut:
    return RetestOut.model_validate(record)


# ── Read ────────────────────────────────────────────────────────────────

@router.get("/findings", response_model=Page[FindingOut])
def list_findings(
    user_id: CurrentUserDep, db: DbDep,
    project_id: uuid.UUID | None = Query(default=None, alias="projectId"),
    status_filter: str | None = Query(default=None, alias="status"),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=50, ge=1, le=200, alias="pageSize"),
) -> Page[FindingOut]:
    items, total = bac_service.list_findings_page(
        db, user_id, project_id, status_filter, page, page_size,
    )
    return Page[FindingOut](
        items=[FindingOut.model_validate(f) for f in items],
        total=total,
    )


# ── Correlation (Phase 5) — declared before /{finding_id} routes ───────

@router.get("/findings/correlations",
            response_model=list[CorrelationCandidateOut])
def correlation_candidates(
    user_id: CurrentUserDep, db: DbDep,
    project_id: uuid.UUID = Query(..., alias="projectId"),
) -> list[CorrelationCandidateOut]:
    return correlation.suggest_correlations(db, user_id, project_id)


@router.post("/findings/correlations/decision",
             response_model=CorrelationDecisionOut)
def decide_correlation(data: CorrelationDecisionIn,
                       user_id: CurrentUserDep, db: DbDep,
                       project_id: uuid.UUID = Query(..., alias="projectId")
                       ) -> CorrelationDecisionOut:
    row = correlation.decide_correlation(db, user_id, project_id, data)
    return CorrelationDecisionOut(
        id=row.id,
        canonical_finding_id=row.canonical_finding_id,
        duplicate_finding_id=row.duplicate_finding_id,
        state=row.state,
        match_score=row.match_score,
        compared_attributes=row.compared_attributes or {},
        decided_at=row.decided_at,
    )


@router.get("/findings/{finding_id}", response_model=FindingOut)
def get_finding(finding_id: uuid.UUID, user_id: CurrentUserDep,
                db: DbDep) -> FindingOut:
    finding = bac_service.get_finding(db, user_id, finding_id)
    return FindingOut.model_validate(finding)


# ── Lifecycle (Phase 5) ────────────────────────────────────────────────

@router.get("/findings/{finding_id}/history",
            response_model=list[FindingHistoryEventOut])
def finding_history(finding_id: uuid.UUID, user_id: CurrentUserDep,
                    db: DbDep) -> list[FindingHistoryEventOut]:
    rows = lifecycle.list_history(db, user_id, finding_id)
    return [_history_out(r, db) for r in rows]


@router.patch("/findings/{finding_id}", response_model=FindingOut)
def update_finding(finding_id: uuid.UUID, data: FindingStatusUpdate,
                   user_id: CurrentUserDep, db: DbDep) -> FindingOut:
    finding = bac_service.update_finding_status(
        db, user_id, finding_id, data.status, data.note
    )
    return FindingOut.model_validate(finding)


@router.put("/findings/{finding_id}/assign", response_model=FindingOut)
def assign_finding(finding_id: uuid.UUID, data: FindingAssignIn,
                   user_id: CurrentUserDep, db: DbDep) -> FindingOut:
    finding = lifecycle.assign(db, user_id, finding_id, data)
    return FindingOut.model_validate(finding)


@router.post("/findings/{finding_id}/notes",
             response_model=FindingHistoryEventOut)
def add_finding_note(finding_id: uuid.UUID, data: FindingNoteIn,
                     user_id: CurrentUserDep,
                     db: DbDep) -> FindingHistoryEventOut:
    event = lifecycle.add_note(db, user_id, finding_id, data)
    db.flush()
    return _history_out(event, db)


@router.put("/findings/{finding_id}/severity-override",
            response_model=FindingOut)
def override_finding_severity(finding_id: uuid.UUID,
                              data: SeverityOverrideIn,
                              user_id: CurrentUserDep,
                              db: DbDep) -> FindingOut:
    finding = lifecycle.override_severity(db, user_id, finding_id, data)
    return FindingOut.model_validate(finding)


@router.put("/findings/{finding_id}/business-impact",
            response_model=FindingOut)
def set_business_impact(finding_id: uuid.UUID,
                        data: FindingDetailIn,
                        user_id: CurrentUserDep,
                        db: DbDep) -> FindingOut:
    finding = lifecycle.set_business_impact(
        db, user_id, finding_id, data.business_impact,
    )
    return FindingOut.model_validate(finding)


# ── Retest (Phase 5) ───────────────────────────────────────────────────

@router.post("/findings/{finding_id}/retest", response_model=RetestOut)
def request_retest(finding_id: uuid.UUID, user_id: CurrentUserDep,
                   db: DbDep) -> RetestOut:
    record = retest.request_retest(db, user_id, finding_id)
    return _retest_out(record)


@router.get("/findings/{finding_id}/retests",
            response_model=list[RetestOut])
def list_finding_retests(finding_id: uuid.UUID, user_id: CurrentUserDep,
                         db: DbDep) -> list[RetestOut]:
    return [_retest_out(r) for r in
            retest.list_retests(db, user_id, finding_id)]


@router.get("/retests/{retest_id}", response_model=RetestOut)
def get_retest(retest_id: uuid.UUID, user_id: CurrentUserDep,
               db: DbDep) -> RetestOut:
    return _retest_out(retest.get_retest(db, user_id, retest_id))
