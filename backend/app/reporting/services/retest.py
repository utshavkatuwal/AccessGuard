"""Remediation retesting (Phase 5) — reuses the Phase 4 engine.

A retest is a NORMAL Phase 4 run (created through bac_service.create_run,
executed by the same worker), scoped to the finding's endpoint and reusing
the original assessment's identity/policy selections so coverage stays
comparable. Scope enforcement runs again at creation — a retest never
bypasses the scope gate.

Outcomes (computed from persisted rows, never from a bare status code):
  fixed           run completed cleanly, the endpoint's cases ran with
                  controls, and NO violation was re-observed
  still_present   the violation was reproduced again (same finding row
                  re-observed, or a new finding for the same violation)
  regressed       the original was resolved/false-positive but the
                  violation reappeared (new finding row)
  inconclusive    run failed/cancelled, cases did not cover the endpoint,
                  or results were otherwise unusable — never claimed fixed

Original findings, their evidence, and their status are never mutated by a
retest; outcomes are recorded on retest_records + finding_status_history.
"""

from __future__ import annotations

import uuid
from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.errors import NotFoundError, ValidationError
from app.models.finding import Finding
from app.models.finding_workflow import FindingStatusHistory, RetestRecord
from app.models.project import AuthorizedTarget, Project
from app.models.test_run import TestCase, TestRun
from app.models.user import User
from app.repositories import audit_repo
from app.schemas.bac import RunCreate
from app.services import bac_service

TERMINAL_RUN_STATUSES = ("completed", "completed_with_errors", "failed", "cancelled")


def _require_project(db: Session, owner_id: uuid.UUID,
                     project_id: uuid.UUID) -> Project:
    project = db.execute(
        select(Project).where(Project.id == project_id,
                              Project.owner_id == owner_id)
    ).scalars().first()
    if project is None:
        raise NotFoundError("Project not found.")
    return project


def _get_finding(db: Session, owner_id: uuid.UUID,
                 finding_id: uuid.UUID) -> Finding:
    finding = db.execute(
        select(Finding)
        .join(Project, Project.id == Finding.project_id)
        .where(Finding.id == finding_id, Project.owner_id == owner_id)
    ).scalars().first()
    if finding is None:
        raise NotFoundError("Finding not found.")
    return finding


def request_retest(db: Session, owner_id: uuid.UUID,
                   finding_id: uuid.UUID) -> RetestRecord:
    """Queue a scoped Phase 4 re-run for one finding."""
    finding = _get_finding(db, owner_id, finding_id)
    if finding.endpoint_id is None:
        raise ValidationError(
            "This finding is not linked to a declared endpoint, so it "
            "cannot be retested automatically."
        )
    if finding.duplicate_of is not None:
        raise ValidationError(
            "This finding is merged into a canonical one — retest the "
            "canonical finding instead."
        )

    # Reuse the original assessment's selections for comparable coverage.
    original_run: TestRun | None = None
    if finding.run_id:
        original_run = db.get(TestRun, finding.run_id)
    config = (original_run.config_snapshot or {}) if original_run else {}

    target = db.execute(
        select(AuthorizedTarget).where(
            AuthorizedTarget.project_id == finding.project_id)
    ).scalars().first()
    if target is None:
        raise ValidationError(
            "No authorized target is configured for this project."
        )

    run = bac_service.create_run(
        db,
        owner_id,
        finding.project_id,
        RunCreate(
            name=f"Retest — {finding.title}"[:120],
            target_id=target.id,
            # Scope: ONLY the finding's endpoint. ScopeGate revalidates.
            endpoint_ids=[finding.endpoint_id],
            identity_ids=[uuid.UUID(str(i)) for i in
                          (config.get("identity_ids") or [])],
            policy_ids=[uuid.UUID(str(p)) for p in
                        (config.get("policy_ids") or [])],
            policy_mode=(original_run.policy_mode
                         if original_run else "Owner & Role Matrix"),
            modification_testing=bool(
                config.get("modification_testing", False)
            ),
        ),
    )

    record = RetestRecord(
        finding_id=finding.id,
        run_id=run.id,
        status=run.status,
        outcome=None,
        original_status=finding.status,
        comparison={},
        created_by=owner_id,
    )
    db.add(record)
    db.add(FindingStatusHistory(
        finding_id=finding.id,
        event_type="retest",
        previous_status=finding.status,
        new_status=finding.status,
        user_id=owner_id,
        detail={"action": "requested", "retestRunId": str(run.id)},
    ))
    audit_repo.record(
        db, user_id=owner_id, action="finding.retest",
        entity_type="finding", entity_id=str(finding.id),
        payload={"runId": str(run.id)},
    )
    db.flush()
    return record


def _violation_reobserved(db: Session, finding: Finding,
                          run: TestRun) -> tuple[bool, str]:
    """Did this run reproduce the finding's violation? (persisted facts)"""
    # 1) The original row was re-observed (upsert updated last evidence).
    evidence = finding.evidence or {}
    if str(evidence.get("last_run_id")) == str(run.id):
        return True, "original_finding_reobserved"
    # 2) A NEW finding row appeared in this run for the same violation
    #    (happens when the original was resolved/false-positive — dedup
    #    excludes those, so a reappearance creates a fresh row).
    fresh = db.execute(
        select(Finding).where(
            Finding.run_id == run.id,
            Finding.project_id == finding.project_id,
            Finding.finding_type == finding.finding_type,
            Finding.method == finding.method,
            Finding.path == finding.path,
        )
    ).scalars().first()
    if fresh is not None:
        return True, "new_finding_row"
    return False, ""


def _endpoint_cases_ran(db: Session, finding: Finding,
                        run: TestRun) -> tuple[bool, int, int]:
    """(covered, completed_cases, failed_controls) for the endpoint."""
    cases = list(db.execute(
        select(TestCase).where(
            TestCase.run_id == run.id,
            TestCase.endpoint_id == finding.endpoint_id,
        )
    ).scalars())
    if not cases:
        return False, 0, 0
    completed = sum(1 for c in cases if c.status == "complete")
    # A control that did NOT end "allowed" means the reference access
    # itself failed — results are unusable for a fixed verdict.
    failed_controls = sum(
        1 for c in cases
        if c.control and c.status == "complete" and c.outcome != "allowed"
    )
    return completed > 0, completed, failed_controls


def finalize_for_run(db: Session, run: TestRun) -> list[RetestRecord]:
    """Compute outcomes for every retest tied to this run (idempotent)."""
    if run.status not in TERMINAL_RUN_STATUSES:
        return []
    records = list(db.execute(
        select(RetestRecord).where(
            RetestRecord.run_id == run.id,
            RetestRecord.outcome.is_(None),
        )
    ).scalars())
    now = datetime.now(timezone.utc)
    for record in records:
        finding = db.get(Finding, record.finding_id)
        if finding is None:  # finding deleted — record stays as-is
            continue
        reobserved, basis = _violation_reobserved(db, finding, run)
        covered, completed, failed_controls = _endpoint_cases_ran(
            db, finding, run
        )
        original_terminal = record.original_status in (
            "resolved", "false_positive",
        )

        comparison: dict = {
            "runStatus": run.status,
            "runCounts": run.counts or {},
            "endpointCasesCovered": covered,
            "endpointCasesCompleted": completed,
            "controlsFailed": failed_controls,
            "violationReobserved": reobserved,
            "observationBasis": basis,
            "originalStatus": record.original_status,
        }

        if run.status in ("failed", "cancelled"):
            outcome = "inconclusive"
            comparison["reason"] = (
                f"The retest run ended '{run.status}' — no usable result."
            )
        elif reobserved and original_terminal:
            outcome = "regressed"
            comparison["reason"] = (
                "The violation reappeared after the finding was marked "
                f"'{record.original_status}'."
            )
        elif reobserved:
            outcome = "still_present"
            comparison["reason"] = (
                "The violation was reproduced again during the retest."
            )
        elif not covered or completed == 0:
            outcome = "inconclusive"
            comparison["reason"] = (
                "The retest did not execute cases for the affected "
                "endpoint, so neither fix nor persistence could be shown."
            )
        elif failed_controls > 0 or run.status == "completed_with_errors":
            outcome = "inconclusive"
            comparison["reason"] = (
                "Controls or cases failed during the retest; a clean "
                "result is required before claiming the issue is fixed."
            )
        else:
            # Controls passed, endpoint cases ran to completion, no
            # violation re-observed. Status codes alone are never the
            # basis — the paired positive control passing is.
            outcome = "fixed"
            comparison["reason"] = (
                "All endpoint cases completed with passing controls and "
                "the violation was not reproduced."
            )

        record.outcome = outcome
        record.status = run.status
        record.comparison = comparison
        record.finalized_at = now
        db.add(FindingStatusHistory(
            finding_id=finding.id,
            event_type="retest",
            previous_status=finding.status,
            new_status=finding.status,
            user_id=record.created_by,
            detail={
                "action": "completed",
                "outcome": outcome,
                "retestRunId": str(run.id),
                "reason": comparison["reason"],
            },
        ))
        audit_repo.record(
            db, user_id=record.created_by, action="finding.retest_completed",
            entity_type="finding", entity_id=str(finding.id),
            payload={"outcome": outcome, "runId": str(run.id)},
        )
    db.flush()
    return records


def get_retest(db: Session, owner_id: uuid.UUID,
               retest_id: uuid.UUID) -> RetestRecord:
    record = db.execute(
        select(RetestRecord)
        .join(Finding, Finding.id == RetestRecord.finding_id)
        .join(Project, Project.id == Finding.project_id)
        .where(RetestRecord.id == retest_id,
               Project.owner_id == owner_id)
    ).scalars().first()
    if record is None:
        raise NotFoundError("Retest not found.")
    _lazy_finalize(db, record)
    return record


def list_retests(db: Session, owner_id: uuid.UUID,
                 finding_id: uuid.UUID) -> list[RetestRecord]:
    _get_finding(db, owner_id, finding_id)
    records = list(db.execute(
        select(RetestRecord)
        .where(RetestRecord.finding_id == finding_id)
        .order_by(RetestRecord.created_at.desc())
    ).scalars())
    for record in records:
        _lazy_finalize(db, record)
    return records


def _lazy_finalize(db: Session, record: RetestRecord) -> None:
    """Safety net: finalize on read if the worker hook was missed."""
    if record.outcome is not None or record.run_id is None:
        return
    run = db.get(TestRun, record.run_id)
    if run is not None and run.status in TERMINAL_RUN_STATUSES:
        finalize_for_run(db, run)


def record_for_run(db: Session, run_id: uuid.UUID) -> RetestRecord | None:
    return db.execute(
        select(RetestRecord).where(RetestRecord.run_id == run_id)
    ).scalars().first()
