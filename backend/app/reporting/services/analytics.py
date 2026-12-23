"""Analytics and assessment comparison (Phase 5) — real rows only.

Every number here is computed from persisted findings, runs, cases, and
workflow history. Empty states are honest: `has_assessments` is false
when a project has no completed runs, retest success_rate stays null
until a definite outcome exists, and zero findings is never phrased as
"secure" anywhere in the API (that wording lives in the UI/docs).
"""

from __future__ import annotations

import uuid
from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.errors import NotFoundError, ValidationError
from app.models.finding import Finding
from app.models.finding_workflow import FindingStatusHistory, RetestRecord
from app.models.project import Project
from app.models.test_run import TestCase, TestRun
from app.reporting.schemas import (
    AnalyticsSummaryOut,
    ComparisonOut,
    ComparisonSideOut,
    RecentRunOut,
    RetestStatsOut,
    RunTrendOut,
    SeverityChangeOut,
    TrendPointOut,
    TrendsOut,
)
from app.reporting.services.severity import effective_severity
from app.schemas.bac import FindingOut

COMPLETED_STATUSES = ("completed", "completed_with_errors")


def _require_project(db: Session, owner_id: uuid.UUID,
                     project_id: uuid.UUID) -> Project:
    project = db.execute(
        select(Project).where(Project.id == project_id,
                              Project.owner_id == owner_id)
    ).scalars().first()
    if project is None:
        raise NotFoundError("Project not found.")
    return project


def _findings_for_project(db: Session, project_id: uuid.UUID) -> list[Finding]:
    return list(db.execute(
        select(Finding).where(Finding.project_id == project_id)
    ).scalars())


# ── Summary ─────────────────────────────────────────────────────────────

def analytics_summary(db: Session, owner_id: uuid.UUID,
                      project_id: uuid.UUID) -> AnalyticsSummaryOut:
    _require_project(db, owner_id, project_id)
    runs = list(db.execute(
        select(TestRun).where(TestRun.project_id == project_id)
        .order_by(TestRun.created_at.desc())
    ).scalars())
    completed = [r for r in runs if r.status in COMPLETED_STATUSES]
    findings = _findings_for_project(db, project_id)

    by_severity: dict[str, int] = {}
    by_type: dict[str, int] = {}
    by_status: dict[str, int] = {}
    for f in findings:
        sev = effective_severity(f)
        by_severity[sev] = by_severity.get(sev, 0) + 1
        by_type[f.finding_type] = by_type.get(f.finding_type, 0) + 1
        by_status[f.status] = by_status.get(f.status, 0) + 1

    openish = sum(by_status.get(s, 0)
                  for s in ("open", "confirmed", "in_remediation"))

    retest_rows = list(db.execute(
        select(RetestRecord)
        .join(Finding, Finding.id == RetestRecord.finding_id)
        .where(Finding.project_id == project_id)
    ).scalars())
    definite = [r for r in retest_rows if r.outcome]
    outcome_counts = {k: 0 for k in
                      ("fixed", "still_present", "inconclusive", "regressed")}
    for r in definite:
        if r.outcome in outcome_counts:
            outcome_counts[r.outcome] += 1
    success_rate = (
        round(outcome_counts["fixed"] / len(definite), 3)
        if definite else None
    )

    recent = [r for r in runs[:5]]
    last_finished = next(
        (r.finished_at for r in runs
         if r.status in COMPLETED_STATUSES and r.finished_at), None
    )

    return AnalyticsSummaryOut(
        has_assessments=bool(completed),
        total_runs=len(runs),
        total_findings=len(findings),
        by_severity=by_severity,
        by_type=by_type,
        by_status=by_status,
        open_count=openish,
        resolved_count=by_status.get("resolved", 0),
        awaiting_remediation=openish,
        recent_runs=[
            RecentRunOut(
                id=r.id, name=r.name, status=r.status,
                cases_total=r.cases_total, cases_completed=r.cases_completed,
                finished_at=r.finished_at, created_at=r.created_at,
            )
            for r in recent
        ],
        retest=RetestStatsOut(
            total=len(retest_rows),
            success_rate=success_rate,
            **outcome_counts,
        ),
        last_assessment_at=last_finished,
    )


# ── Trends ──────────────────────────────────────────────────────────────

def trends(db: Session, owner_id: uuid.UUID,
           project_id: uuid.UUID) -> TrendsOut:
    _require_project(db, owner_id, project_id)
    findings = _findings_for_project(db, project_id)

    daily: dict[str, int] = {}
    for f in findings:
        day = (f.first_detected_at or f.created_at)
        key = day.astimezone(timezone.utc).strftime("%Y-%m-%d")
        daily[key] = daily.get(key, 0) + 1
    daily_points = [
        TrendPointOut(day=day, new_findings=daily[day])
        for day in sorted(daily)
    ]

    runs = list(db.execute(
        select(TestRun)
        .where(TestRun.project_id == project_id,
               TestRun.status.in_(COMPLETED_STATUSES))
        .order_by(TestRun.created_at)
    ).scalars())
    per_run: list[RunTrendOut] = []
    for run in runs:
        count = sum(
            1 for f in findings
            if _observed_in(f, run) and f.first_detected_at and
            run.created_at and f.first_detected_at >= run.created_at
        )
        per_run.append(RunTrendOut(
            run_id=run.id, run_name=run.name,
            finished_at=run.finished_at, new_findings=count,
        ))
    return TrendsOut(daily=daily_points, per_run=per_run)


def _observed_in(finding: Finding, run: TestRun) -> bool:
    """Did this run exercise this finding (creation or re-observation)?"""
    if finding.run_id == run.id:
        return True
    last = (finding.evidence or {}).get("last_run_id")
    return last is not None and str(last) == str(run.id)


# ── Comparison ──────────────────────────────────────────────────────────

def _side(db: Session, run: TestRun, findings: list[Finding]) -> ComparisonSideOut:
    endpoints = db.execute(
        select(TestCase.endpoint_id).where(
            TestCase.run_id == run.id,
            TestCase.endpoint_id.is_not(None),
        ).distinct()
    ).scalars().all()
    observed = [f for f in findings if _observed_in(f, run)]
    return ComparisonSideOut(
        id=run.id, name=run.name, status=run.status,
        finished_at=run.finished_at,
        cases_total=run.cases_total, findings_total=len(observed),
        endpoints_covered=len(set(endpoints)),
    )


def compare_runs(db: Session, owner_id: uuid.UUID,
                 project_id: uuid.UUID, run_a_id: uuid.UUID,
                 run_b_id: uuid.UUID) -> ComparisonOut:
    _require_project(db, owner_id, project_id)
    if run_a_id == run_b_id:
        raise ValidationError("Select two different assessments to compare.")
    runs = list(db.execute(
        select(TestRun).where(
            TestRun.id.in_([run_a_id, run_b_id]),
            TestRun.project_id == project_id,
        )
    ).scalars())
    if len(runs) != 2:
        raise NotFoundError("Assessment not found for this project.")
    by_id = {r.id: r for r in runs}
    run_a, run_b = by_id[run_a_id], by_id[run_b_id]
    for run in (run_a, run_b):
        if run.status not in COMPLETED_STATUSES:
            raise ValidationError(
                "Only completed assessments can be compared."
            )

    findings = _findings_for_project(db, project_id)
    observed_a = {f.id for f in findings if _observed_in(f, run_a)}
    observed_b = {f.id for f in findings if _observed_in(f, run_b)}

    new_rows: list[Finding] = []
    resolved_rows: list[Finding] = []
    persistent_rows: list[Finding] = []
    reappearing_rows: list[Finding] = []

    for f in findings:
        in_a, in_b = f.id in observed_a, f.id in observed_b
        if in_a and in_b:
            persistent_rows.append(f)
        elif in_b and not in_a:
            # Existed before run A's window but wasn't observed there →
            # reappearing; first seen inside the window → new.
            if f.first_detected_at and run_a.created_at and \
                    f.first_detected_at < run_a.created_at:
                reappearing_rows.append(f)
            else:
                new_rows.append(f)
        elif in_a and not in_b:
            resolved_rows.append(f)

    # Severity changes are only detectable from workflow history — the
    # engine does not store a per-run severity snapshot (documented
    # limitation, surfaced in `limitations` below).
    severity_events = list(db.execute(
        select(FindingStatusHistory).where(
            FindingStatusHistory.event_type == "severity",
            FindingStatusHistory.finding_id.in_(
                list(observed_a & observed_b) or [uuid.UUID(int=0)]
            ),
        )
    ).scalars())
    changed_ids = {e.finding_id for e in severity_events}
    severity_changed = [
        SeverityChangeOut(
            finding=FindingOut.model_validate(f),
            previous_severity=(e.detail or {}).get("previousSeverity"),
            new_severity=(e.detail or {}).get("newSeverity"),
        )
        for f in findings
        if f.id in changed_ids
        for e in [next(x for x in severity_events
                       if x.finding_id == f.id)]
    ]

    # Endpoint coverage per run.
    def covered(run: TestRun) -> set[str]:
        rows = db.execute(
            select(TestCase.method, TestCase.path).where(
                TestCase.run_id == run.id).distinct()
        ).all()
        return {f"{m} {p}" for m, p in rows}

    eps_a, eps_b = covered(run_a), covered(run_b)

    # Configuration differences (coverage caveats).
    cfg_a = run_a.config_snapshot or {}
    cfg_b = run_b.config_snapshot or {}
    config_differences: list[str] = []
    for key, label in (
        ("endpoint_ids", "selected endpoints"),
        ("identity_ids", "test identities"),
        ("policy_ids", "authorization policies"),
    ):
        if (cfg_a.get(key) or []) != (cfg_b.get(key) or []):
            config_differences.append(
                f"The runs used different {label}."
            )
    if run_a.policy_mode != run_b.policy_mode:
        config_differences.append(
            f"Policy mode changed: '{run_a.policy_mode}' vs "
            f"'{run_b.policy_mode}'."
        )
    if bool(cfg_a.get("modification_testing")) != \
            bool(cfg_b.get("modification_testing")):
        config_differences.append(
            "Reversible modification testing differed between runs."
        )
    if eps_a != eps_b:
        config_differences.append(
            f"Endpoint coverage differs ({len(eps_a)} vs {len(eps_b)} "
            "operations exercised)."
        )

    limitations: list[str] = []
    if config_differences:
        limitations.append(
            "The two assessments did not run with identical "
            "configuration; differences are listed above and may explain "
            "some new or absent findings."
        )
    if eps_a != eps_b:
        limitations.append(
            "An endpoint exercised in one run but not the other cannot "
            "produce a fair new/resolved verdict for its findings."
        )
    limitations.append(
        "'Resolved' means the finding was not re-observed in the later "
        "run; it is not proof of a fix unless a dedicated retest "
        "confirmed it."
    )
    limitations.append(
        "Severity changes are detected from reviewer override history "
        "only — per-run severity snapshots are not stored, so machine "
        "severity is stable by construction."
    )

    return ComparisonOut(
        run_a=_side(db, run_a, findings),
        run_b=_side(db, run_b, findings),
        new_findings=[FindingOut.model_validate(f) for f in new_rows],
        resolved_findings=[FindingOut.model_validate(f) for f in resolved_rows],
        persistent_findings=[
            FindingOut.model_validate(f) for f in persistent_rows
        ],
        reappearing_findings=[
            FindingOut.model_validate(f) for f in reappearing_rows
        ],
        severity_changed=severity_changed,
        endpoints_only_in_a=sorted(eps_a - eps_b),
        endpoints_only_in_b=sorted(eps_b - eps_a),
        endpoints_in_both=sorted(eps_a & eps_b),
        config_differs=bool(config_differences),
        config_differences=config_differences,
        limitations=limitations,
    )
