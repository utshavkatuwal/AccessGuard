"""Consistent point-in-time report snapshots (Phase 5).

Everything a report shows is copied here at generation time from
persisted AccessGuard rows — project, assessment runs, scope, testing
configuration, findings with their evidence, retest outcomes. Rendering
reads only these copies, so later finding edits can never silently alter
an already-generated report.

Rules enforced here:
  * No credential material, tokens, cookies, or passwords can enter a
    snapshot: every copied dict goes through redact() (key-based scrub +
    bearer-token pattern), and identities contribute names/roles only.
  * Nothing is invented. Missing information is represented as
    "unavailable"/omitted sections, never guessed — business impact,
    scope, and methodology come from stored rows or documented engine
    behaviour only.
"""

from __future__ import annotations

import re
import uuid
from typing import Any

from sqlalchemy.orm import Session

from app.models.endpoint import Endpoint
from app.models.finding import Finding
from app.models.identity import TestIdentity
from app.models.ownership import ResourceOwnership
from app.models.policy import AuthorizationPolicy
from app.models.project import AuthorizedTarget, Project
from app.models.report import SecurityReport
from app.models.role import TargetRole
from app.models.test_run import TestRun
from app.models.user import User
from app.reporting.schemas import REPORT_SCHEMA_VERSION, ReportType
from app.reporting.services.severity import (
    METHODOLOGY_PARAGRAPHS,
    effective_severity,
    severity_rationale,
)

# ── Redaction ───────────────────────────────────────────────────────────

SENSITIVE_KEY_RE = re.compile(
    r"(password|passwd|secret|token|authorization|cookie|credential|"
    r"api[_-]?key|private[_-]?key|session|bearer)",
    re.IGNORECASE,
)
BEARER_RE = re.compile(r"(?i)\b(bearer|basic)\s+[A-Za-z0-9\-._~+/=]{8,}")
# Free-text secret shapes inside stored excerpts: "token=...", "password:
# ...", fixture-style tokens, and JWTs. Response excerpts are stored
# unredacted by the engine, so exports MUST scrub them here.
INLINE_SECRET_RE = re.compile(
    r"(?i)\b(token|secret|password|passwd|api[_-]?key|authorization|cookie)"
    r"(\s*[:=]\s*)([^\s,;\"']+)"
)
TOKEN_LIKE_RE = re.compile(
    r"\b(tok-[A-Za-z0-9_-]{6,}"
    r"|eyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,})\b"
)
REDACTED = "[REDACTED]"


def redact(value: Any, _depth: int = 0) -> Any:
    """Recursively scrub secret-looking keys and bearer patterns."""
    if _depth > 12:
        return value
    if isinstance(value, dict):
        out: dict[str, Any] = {}
        for key, item in value.items():
            if isinstance(key, str) and SENSITIVE_KEY_RE.search(key):
                out[key] = REDACTED
            else:
                out[key] = redact(item, _depth + 1)
        return out
    if isinstance(value, list):
        return [redact(v, _depth + 1) for v in value]
    if isinstance(value, str):
        out = BEARER_RE.sub(lambda m: f"{m.group(1)} {REDACTED}", value)
        out = INLINE_SECRET_RE.sub(
            lambda m: f"{m.group(1)}{m.group(2)}{REDACTED}", out,
        )
        out = TOKEN_LIKE_RE.sub(REDACTED, out)
        return out
    return value


# ── Section builders ────────────────────────────────────────────────────

def _iso(value) -> str | None:
    return value.isoformat() if value else None


def build_finding_payload(finding: Finding) -> dict:
    """One self-contained finding copy (evidence included, redacted)."""
    return {
        "id": str(finding.id),
        "runId": str(finding.run_id) if finding.run_id else None,
        "caseId": str(finding.case_id) if finding.case_id else None,
        "endpointId": str(finding.endpoint_id) if finding.endpoint_id else None,
        "method": finding.method,
        "path": finding.path,
        "findingType": finding.finding_type,
        "title": finding.title,
        "description": finding.description,
        "resourceClass": finding.resource_class,
        "resourceIdentifier": finding.resource_identifier,
        "affectedRole": finding.affected_role,
        "expectedBehavior": finding.expected_behavior,
        "observedBehavior": finding.observed_behavior,
        "evidence": redact(finding.evidence or {}),
        "confidence": finding.confidence,
        "severity": effective_severity(finding),
        "machineSeverity": finding.severity,
        "severityOriginal": finding.severity_original,
        "severityOverride": finding.severity_override,
        "severityJustification": finding.severity_override_justification,
        "severityOverriddenAt": _iso(finding.severity_overridden_at),
        "severityRationale": severity_rationale(finding),
        "status": finding.status,
        "businessImpact": finding.business_impact or "",
        "remediation": finding.remediation,
        "assignedTo": str(finding.assigned_to) if finding.assigned_to else None,
        "duplicateOf": str(finding.duplicate_of) if finding.duplicate_of else None,
        "firstDetectedAt": _iso(finding.first_detected_at),
        "lastObservedAt": _iso(finding.last_observed_at),
        "createdAt": _iso(finding.created_at),
        "updatedAt": _iso(finding.updated_at),
    }


def _summary(findings: list[Finding]) -> dict:
    by_severity: dict[str, int] = {}
    by_type: dict[str, int] = {}
    by_status: dict[str, int] = {}
    by_confidence: dict[str, int] = {}
    for f in findings:
        sev = effective_severity(f)
        by_severity[sev] = by_severity.get(sev, 0) + 1
        by_type[f.finding_type] = by_type.get(f.finding_type, 0) + 1
        by_status[f.status] = by_status.get(f.status, 0) + 1
        by_confidence[f.confidence] = by_confidence.get(f.confidence, 0) + 1
    return {
        "total": len(findings),
        "bySeverity": by_severity,
        "byType": by_type,
        "byStatus": by_status,
        "byConfidence": by_confidence,
    }


def _assessments(runs: list[TestRun]) -> list[dict]:
    return [
        {
            "id": str(run.id),
            "name": run.name,
            "status": run.status,
            "policyMode": run.policy_mode,
            "casesTotal": run.cases_total,
            "casesCompleted": run.cases_completed,
            "counts": run.counts or {},
            "startedAt": _iso(run.started_at),
            "finishedAt": _iso(run.finished_at),
            "createdAt": _iso(run.created_at),
            # ids/flags only — validated at run creation, no secrets.
            "configSnapshot": redact(run.config_snapshot or {}),
        }
        for run in runs
    ]


def _scope(db: Session, project: Project, runs: list[TestRun]) -> dict:
    target_row = db.query(AuthorizedTarget).filter(
        AuthorizedTarget.project_id == project.id
    ).first()
    # Endpoint coverage actually exercised by the chosen runs.
    run_ids = [r.id for r in runs]
    endpoint_rows = (
        db.query(Endpoint)
        .filter(Endpoint.project_id == project.id)
        .all()
    )
    covered: set[str] = set()
    if run_ids:
        from app.models.test_run import TestCase

        case_rows = (
            db.query(TestCase.method, TestCase.path)
            .filter(TestCase.run_id.in_(run_ids))
            .distinct()
            .all()
        )
        covered = {f"{method} {path}" for method, path in case_rows}
    return {
        "target": {
            "baseUrl": target_row.base_url if target_row else None,
            "targetName": target_row.target_name if target_row else None,
            # Raw stored strings (newline-separated patterns).
            "allowedPaths": (target_row.allowed_paths or "") if target_row else "",
            "excludedPaths": (target_row.excluded_paths or "") if target_row else "",
            "localTargetApproved": bool(
                target_row.local_target_approved if target_row else False
            ),
        },
        "endpoints": sorted(covered),
        "endpointCount": len(covered),
        "declaredEndpointCount": len(endpoint_rows),
    }


def _testing_configuration(
    db: Session, project: Project, runs: list[TestRun]
) -> dict:
    identities = (
        db.query(TestIdentity)
        .filter(TestIdentity.project_id == project.id)
        .all()
    )
    roles = {r.id: r for r in db.query(TargetRole).filter(
        TargetRole.project_id == project.id).all()}
    selected_ids: set[uuid.UUID] = set()
    for run in runs:
        for raw in (run.config_snapshot or {}).get("identity_ids", []):
            try:
                selected_ids.add(uuid.UUID(str(raw)))
            except ValueError:
                continue
    identity_rows = [i for i in identities if i.id in selected_ids] or identities
    ownership_count = (
        db.query(ResourceOwnership)
        .filter(ResourceOwnership.project_id == project.id)
        .count()
    )
    policies = (
        db.query(AuthorizationPolicy)
        .filter(AuthorizationPolicy.project_id == project.id)
        .all()
    )
    modification = any(
        bool((r.config_snapshot or {}).get("modification_testing"))
        for r in runs
    )
    return {
        "identities": [
            {
                "name": i.name,
                "role": roles[i.role_id].name if i.role_id in roles else None,
                "authHeaderType": i.auth_header_type,
                # NEVER the credential — names/types only.
                "credentialConfigured": i.credential is not None,
            }
            for i in sorted(identity_rows, key=lambda x: x.name)
        ],
        "ownershipRecordCount": ownership_count,
        "policies": [
            {"name": p.name, "mode": p.mode, "enabled": p.enabled,
             "ruleCount": len(p.rules)}
            for p in sorted(policies, key=lambda x: x.name)
        ],
        "modificationTesting": modification,
        "policyModes": sorted({r.policy_mode for r in runs}),
    }


def _retests(db: Session, findings: list[Finding]) -> list[dict]:
    from app.models.finding_workflow import RetestRecord

    if not findings:
        return []
    ids = [f.id for f in findings]
    rows = (
        db.query(RetestRecord)
        .filter(RetestRecord.finding_id.in_(ids))
        .order_by(RetestRecord.created_at.desc())
        .all()
    )
    titles = {f.id: f.title for f in findings}
    return [
        {
            "findingId": str(r.finding_id),
            "findingTitle": titles.get(r.finding_id, ""),
            "runId": str(r.run_id) if r.run_id else None,
            "status": r.status,
            "outcome": r.outcome,
            "originalStatus": r.original_status,
            "comparison": redact(r.comparison or {}),
            "finalizedAt": _iso(r.finalized_at),
            "createdAt": _iso(r.created_at),
        }
        for r in rows
    ]


def build_snapshot(
    db: Session,
    *,
    report: SecurityReport,
    project: Project,
    report_type: ReportType,
    runs: list[TestRun],
    findings: list[Finding],
    generated_by: User | None,
) -> dict:
    """Assemble the full immutable report context (camelCase JSON)."""
    snapshot: dict[str, Any] = {
        "schemaVersion": REPORT_SCHEMA_VERSION,
        "generatedAt": _iso(report.generated_at),
        "report": {
            "id": str(report.id),
            "type": report.report_type,
            "title": report.title,
            "version": report.version,
            "parentReportId": (
                str(report.parent_report_id) if report.parent_report_id else None
            ),
            "generatedBy": generated_by.username if generated_by else None,
            "generatedByUserId": str(generated_by.id) if generated_by else None,
        },
        "project": {
            "id": str(project.id),
            "name": project.name,
            "description": project.description or "",
            "environment": project.environment,
            "targetUrl": project.target_url or "",
            "scopeSummary": project.scope_summary or "",
            "createdAt": _iso(project.created_at),
        },
        "assessments": _assessments(runs),
        "scope": _scope(db, project, runs),
        "methodology": {
            "approach": (
                "AccessGuard performs directed Broken Access Control testing "
                "against explicitly declared endpoints using declared test "
                "identities. Every probe is paired with a positive owner or "
                "role control; a finding is recorded only when the control "
                "passes and evidence beyond the HTTP status code confirms the "
                "violation (resource-identity match, sensitive field "
                "exposure, verified state change, or ≥90% response "
                "similarity to the authorized control)."
            ),
            "severityAndConfidence": METHODOLOGY_PARAGRAPHS,
            "outcomes": {
                "confirmed_violation": "Control passed; violation reproduced "
                                       "with confirming evidence.",
                "potential_weakness": "Signal observed, confirming control "
                                      "did not complete — not reported as a "
                                      "finding.",
                "denied": "Access correctly denied by the target.",
                "allowed": "Access allowed as expected by policy.",
                "inconclusive": "Control failed or no response — result "
                                "unusable, never reported as a finding.",
                "execution_error": "Request could not be completed "
                                   "(network/timeout) — not evidence of "
                                   "either secure or insecure behaviour.",
            },
        },
        "testingConfiguration": _testing_configuration(db, project, runs),
        "limitations": LIMITATIONS,
        "summary": _summary(findings),
        "findings": [build_finding_payload(f) for f in findings],
        "retests": _retests(db, findings),
        "metadata": {
            "reportId": str(report.id),
            "selection": {
                "runIds": [str(r.id) for r in runs],
                "findingCount": len(findings),
            },
            "generator": "AccessGuard reporting engine",
        },
    }
    return snapshot


LIMITATIONS = [
    "Testing was limited to the endpoints, identities, and authorization "
    "policies explicitly selected for the included assessments; endpoints "
    "outside that selection were not exercised.",
    "AccessGuard does not crawl, scan the internet, brute-force "
    "credentials, chain exploits, or execute destructive methods "
    "(including DELETE). Absence of a finding in this report is NOT "
    "proof that the application is secure — only that no violation was "
    "confirmed within the tested scope.",
    "Findings reflect a point in time: the target application may have "
    "changed since the assessment ran. Retest results, when present, "
    "reflect a separate later run and are reported alongside the "
    "original observation.",
    "Evidence excerpts are truncated and redacted (authentication "
    "material removed) to keep reports safe to share; raw response bodies "
    "are not included in full.",
    "Business impact fields are provided by the assessment team; where "
    "no impact statement has been recorded, the report marks the field "
    "unavailable rather than inferring impact.",
]
