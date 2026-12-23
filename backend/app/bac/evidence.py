"""Evidence assembly and finding persistence.

Evidence rows store only redacted, JSON-safe comparison facts. Findings
are created only from confirmed_violation classifications whose paired
control passed (enforced by classification.classify_probe), carry the
documented severity, and start in status "open".
"""

from __future__ import annotations

import uuid
from typing import Any

from sqlalchemy.orm import Session

from app.bac.classification import Classification
from app.bac.execution import ExecutionResult, redact_request_headers
from app.models.finding import Finding
from app.models.test_run import TestCase, TestEvidence, TestExecution

# Hard cap so a huge response never bloats an evidence row.
EXCERPT_LIMIT = 4000


def excerpt(text: str, limit: int = EXCERPT_LIMIT) -> str:
    if len(text) <= limit:
        return text
    return text[:limit] + "…[truncated]"


def record_execution(
    db: Session,
    case: TestCase,
    result: ExecutionResult,
    *,
    step: str = "probe",
    subject_identity_id: uuid.UUID | None = None,
) -> TestExecution:
    """Persist one HTTP attempt with redacted headers and capped bodies."""
    execution = TestExecution(
        case_id=case.id,
        step=step,
        subject_identity_id=subject_identity_id,
        request_method=result.method,
        request_url=result.url,
        request_headers=redact_request_headers(dict(result.request_headers)),
        request_body_excerpt="",
        response_status=result.status,
        response_headers=dict(result.headers),
        response_size=result.size,
        response_excerpt=excerpt(result.body_excerpt),
        duration_ms=result.duration_ms,
        error=(result.error or "")[:2000],
    )
    db.add(execution)
    db.flush()
    return execution


def record_evidence(
    db: Session,
    case: TestCase,
    execution: TestExecution | None,
    expected: str,
    classification: Classification,
    comparison: dict[str, Any],
) -> TestEvidence:
    evidence = TestEvidence(
        case_id=case.id,
        execution_id=execution.id if execution else None,
        expected_outcome=expected,
        classification=classification.outcome,
        comparison=comparison,
        detail=excerpt(str(classification.detail.get("reason", "")), 2000),
    )
    db.add(evidence)
    db.flush()
    return evidence


def upsert_finding(
    db: Session,
    *,
    case: TestCase,
    project_id: uuid.UUID,
    run_id: uuid.UUID,
    classification: Classification,
    comparison: dict[str, Any],
    evidence: TestEvidence,
    subject_label: str,
    owner_label: str,
) -> Finding | None:
    """Create (or re-observe) a finding for a confirmed violation."""
    if not classification.create_finding:
        return None
    resource_masked = mask_identifier(case.resource_identifier)
    # Dedupe key: same run+case never duplicates; across runs, same
    # method/path/type/subject is treated as the same finding.
    existing = (
        db.query(Finding)
        .filter(
            Finding.project_id == project_id,
            Finding.finding_type == classification.finding_type,
            Finding.method == case.method,
            Finding.path == case.path,
            Finding.affected_identity_id == case.subject_identity_id,
            Finding.status.notin_(["false_positive", "resolved"]),
        )
        .first()
    )
    if existing is not None:
        existing.last_observed_at = evidence.created_at or existing.last_observed_at
        existing.evidence = {
            **(existing.evidence or {}),
            "last_run_id": str(run_id),
            "comparison": comparison,
            "execution_id": str(evidence.execution_id) if evidence.execution_id else None,
        }
        db.flush()
        return existing

    finding = Finding(
        project_id=project_id,
        run_id=run_id,
        case_id=case.id,
        endpoint_id=case.endpoint_id,
        method=case.method,
        path=case.path,
        finding_type=classification.finding_type,
        title=classification.title[:200],
        description=classification.description,
        resource_class=case.resource_class,
        resource_identifier=resource_masked,
        affected_identity_id=case.subject_identity_id,
        affected_role=subject_label,
        expected_behavior=f"Expected: {case.expected} "
                          f"(subject: {subject_label or 'anonymous'})",
        observed_behavior=classification.observed or
                          f"Observed successful access (status "
                          f"{comparison.get('probe_status')}).",
        evidence={
            "case_id": str(case.id),
            "run_id": str(run_id),
            "execution_id": str(evidence.execution_id)
            if evidence.execution_id else None,
            "comparison": comparison,
            "evidence_id": str(evidence.id),
            "owner_subject": mask_identifier(owner_label),
            "evidence_reasons": classification.detail.get(
                "evidence_reasons", []
            ),
        },
        confidence="confirmed",
        severity=classification.severity,
        status="open",
        remediation=classification.remediation,
    )
    db.add(finding)
    db.flush()
    return finding


def mask_identifier(value: str) -> str:
    """Mask a resource identifier for display: usr_1041 → usr_…1041."""
    if not value:
        return ""
    if len(value) <= 6:
        return "…" + value[-2:] if len(value) > 2 else "…"
    return f"{value[:4]}…{value[-4:]}"
