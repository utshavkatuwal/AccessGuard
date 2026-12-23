"""Finding correlation: suggest → human review → merge/reject (Phase 5).

Comparison attributes (per spec): project, category (finding_type),
endpoint + method, resource, policy, identity. Nothing is ever merged
automatically — uncertain matches are surfaced as suggestions and only a
reviewer's explicit decision persists a link.

On merge:
  * the canonical finding keeps its own evidence intact;
  * the duplicate keeps ALL of its evidence and execution refs too —
    `duplicate_of` is a pointer, never a deletion;
  * a correlation row + a finding_status_history note record the decision.
"""

from __future__ import annotations

import uuid

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.errors import NotFoundError, ValidationError
from app.models.finding import Finding
from app.models.finding_workflow import FindingCorrelation, FindingStatusHistory
from app.models.project import Project
from app.repositories import audit_repo
from app.reporting.schemas import (
    CorrelationCandidateOut,
    CorrelationDecisionIn,
)
from app.schemas.bac import FindingOut

# Attribute groups compared, in spec order. Score = matching groups /
# total groups evaluated; a suggestion requires both a category match and
# an endpoint match (or an exact resource match) — never auto-merged.
COMPARED_GROUPS = (
    "project", "category", "endpointMethod", "resource", "policy", "identity",
)


def _require_project(db: Session, owner_id: uuid.UUID,
                     project_id: uuid.UUID) -> Project:
    project = db.execute(
        select(Project).where(Project.id == project_id,
                              Project.owner_id == owner_id)
    ).scalars().first()
    if project is None:
        raise NotFoundError("Project not found.")
    return project


def _attributes(finding: Finding) -> dict:
    evidence = finding.evidence or {}
    comparison = evidence.get("comparison") or {}
    return {
        "project": str(finding.project_id),
        "category": finding.finding_type,
        "endpointMethod": f"{finding.method} {finding.path}".strip(),
        "resource": (
            f"{finding.resource_class}:{finding.resource_identifier}".strip(":")
        ),
        # The finding snapshot does not carry policy ids directly; the
        # evidence summary may — otherwise this group is "unavailable"
        # and simply does not count toward the score.
        "policy": comparison.get("policyIds") or evidence.get("policyIds"),
        "identity": (
            str(finding.affected_identity_id)
            if finding.affected_identity_id else None
        ),
    }


def _score(a: dict, b: dict) -> tuple[float, dict]:
    """Return (score, compared attributes with match flags)."""
    compared: dict = {}
    matched = 0
    evaluated = 0
    for group in COMPARED_GROUPS:
        if group in ("policy",) and (a[group] is None or b[group] is None):
            compared[group] = {"a": a[group], "b": b[group], "matched": None}
            continue  # unavailable on one side — excluded from scoring
        evaluated += 1
        same = a[group] == b[group]
        matched += int(same)
        compared[group] = {"a": a[group], "b": b[group], "matched": same}
    score = (matched / evaluated) if evaluated else 0.0
    return score, compared


def suggest_correlations(db: Session, owner_id: uuid.UUID,
                         project_id: uuid.UUID) -> list[CorrelationCandidateOut]:
    """Live-computed candidate pairs, newest-first, excluding decided ones."""
    _require_project(db, owner_id, project_id)
    findings = list(db.execute(
        select(Finding)
        .where(Finding.project_id == project_id,
               Finding.duplicate_of.is_(None))
        .order_by(Finding.created_at)
    ).scalars())

    decided: set[tuple[uuid.UUID, uuid.UUID]] = set()
    rows = db.execute(
        select(FindingCorrelation).where(
            FindingCorrelation.project_id == project_id)
    ).scalars()
    for row in rows:
        decided.add((row.canonical_finding_id, row.duplicate_finding_id))
        decided.add((row.duplicate_finding_id, row.canonical_finding_id))

    candidates: list[CorrelationCandidateOut] = []
    for i, canonical in enumerate(findings):
        attrs_a = _attributes(canonical)
        for duplicate in findings[i + 1:]:
            key = (canonical.id, duplicate.id)
            if key in decided:
                continue
            attrs_b = _attributes(duplicate)
            # Both sides must be in the same project and same category.
            if attrs_a["category"] != attrs_b["category"]:
                continue
            # Spec: endpoint+method OR exact resource must match before a
            # pair is even worth reviewing.
            endpoint_match = attrs_a["endpointMethod"] == attrs_b["endpointMethod"]
            resource_match = (
                bool(attrs_a["resource"]) and
                attrs_a["resource"] == attrs_b["resource"]
            )
            if not (endpoint_match or resource_match):
                continue
            score, compared = _score(attrs_a, attrs_b)
            if score < 0.5:
                continue
            compared["decisionBasis"] = (
                "endpoint+method match" if endpoint_match
                else "resource match"
            )
            candidates.append(CorrelationCandidateOut(
                canonical_finding=FindingOut.model_validate(canonical),
                duplicate_finding=FindingOut.model_validate(duplicate),
                match_score=round(score, 3),
                compared_attributes=compared,
            ))
    # Strongest matches first.
    candidates.sort(key=lambda c: -c.match_score)
    return candidates


def decide_correlation(db: Session, owner_id: uuid.UUID,
                       project_id: uuid.UUID,
                       data: CorrelationDecisionIn) -> FindingCorrelation:
    """Persist a reviewer's merge/reject decision."""
    _require_project(db, owner_id, project_id)
    if data.canonical_id == data.duplicate_id:
        raise ValidationError("A finding cannot be correlated with itself.")
    canonical = db.get(Finding, data.canonical_id)
    duplicate = db.get(Finding, data.duplicate_id)
    if canonical is None or duplicate is None:
        raise NotFoundError("Finding not found.")
    if canonical.project_id != project_id or duplicate.project_id != project_id:
        raise NotFoundError("Finding not found.")
    if data.decision == "merge" and duplicate.duplicate_of is not None:
        raise ValidationError("That finding is already merged.")

    attrs_a = _attributes(canonical)
    attrs_b = _attributes(duplicate)
    score, compared = _score(attrs_a, attrs_b)
    compared["decisionBasis"] = data.decision
    compared["note"] = data.note

    existing = db.execute(
        select(FindingCorrelation).where(
            FindingCorrelation.canonical_finding_id == data.canonical_id,
            FindingCorrelation.duplicate_finding_id == data.duplicate_id,
        )
    ).scalars().first()

    if data.decision == "merge":
        # Pointer only — both findings keep every evidence row and
        # execution reference they had.
        duplicate.duplicate_of = canonical.id
        state = "merged"
    else:
        state = "rejected"

    if existing is None:
        row = FindingCorrelation(
            project_id=project_id,
            canonical_finding_id=canonical.id,
            duplicate_finding_id=duplicate.id,
            state=state,
            match_score=score,
            compared_attributes=compared,
            decided_by=owner_id,
            decided_at=None,
        )
        db.add(row)
        db.flush()
    else:
        row = existing
        row.state = state
        row.match_score = score
        row.compared_attributes = compared
        row.decided_by = owner_id
    from datetime import datetime, timezone

    row.decided_at = datetime.now(timezone.utc)

    db.add(FindingStatusHistory(
        finding_id=duplicate.id,
        event_type="correlation",
        previous_status=duplicate.status,
        new_status=duplicate.status,
        user_id=owner_id,
        detail={
            "decision": data.decision,
            "canonicalFindingId": str(canonical.id),
            "matchScore": round(score, 3),
            "note": data.note,
        },
    ))
    audit_repo.record(
        db, user_id=owner_id, action="finding.correlate",
        entity_type="finding", entity_id=str(duplicate.id),
        payload={
            "decision": data.decision,
            "canonicalId": str(canonical.id),
            "matchScore": round(score, 3),
        },
    )
    db.flush()
    return row
