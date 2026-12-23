"""Report orchestration (Phase 5): selection → snapshot → artifacts.

One transaction builds the immutable snapshot (report row + per-finding
copies); rendering then reads only those copies. Artifacts are written
under the configured storage directory with unpredictable UUID filenames,
outside any web-served path, and are reachable exclusively through the
owner-checked download endpoint.

Regeneration never mutates an existing report: it creates a NEW row with
version+1 (parent lineage recorded), so previously generated artifacts
remain byte-identical forever.
"""

from __future__ import annotations

import hashlib
import json
import uuid
from datetime import datetime, timezone
from pathlib import Path

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import Settings, get_settings
from app.core.errors import ConflictError, NotFoundError, ValidationError
from app.models.finding import Finding
from app.models.project import Project
from app.models.report import ReportFindingSnapshot, SecurityReport
from app.models.test_run import TestRun
from app.models.user import User
from app.reporting.generators import html as html_gen
from app.reporting.generators import json_export as json_gen
from app.reporting.generators import pdf as pdf_gen
from app.repositories import audit_repo
from app.reporting.services import snapshot as snapshot_mod
from app.reporting.schemas import (
    REPORT_SCHEMA_VERSION,
    ReportCreate,
    ReportType,
)

TYPE_LABELS = {
    "full_assessment": "Full Security Assessment Report",
    "technical_vulnerability": "Technical Vulnerability Report",
    "executive_summary": "Executive Summary",
    "remediation_focus": "Remediation-Focused Report",
    "test_run": "Test-Run Report",
}

ARTIFACT_FORMATS = ("pdf", "html", "json")

# Terminal run states a report may be built from.
_REPORTABLE_RUN_STATUSES = ("completed", "completed_with_errors")


def _require_project(db: Session, owner_id: uuid.UUID,
                     project_id: uuid.UUID) -> Project:
    project = db.execute(
        select(Project).where(Project.id == project_id,
                              Project.owner_id == owner_id)
    ).scalars().first()
    if project is None:
        raise NotFoundError("Project not found.")
    return project


def get_report(db: Session, owner_id: uuid.UUID,
               report_id: uuid.UUID) -> SecurityReport:
    report = db.execute(
        select(SecurityReport)
        .join(Project, Project.id == SecurityReport.project_id)
        .where(SecurityReport.id == report_id,
               Project.owner_id == owner_id)
    ).scalars().first()
    if report is None:
        raise NotFoundError("Report not found.")
    return report


def list_reports(db: Session, owner_id: uuid.UUID, project_id: uuid.UUID,
                 page: int = 1, page_size: int = 25
                 ) -> tuple[list[SecurityReport], int]:
    _require_project(db, owner_id, project_id)
    base = (
        select(SecurityReport)
        .where(SecurityReport.project_id == project_id)
        .order_by(SecurityReport.created_at.desc())
    )
    total = len(db.execute(base).scalars().all())
    items = list(db.execute(
        base.offset((page - 1) * page_size).limit(page_size)
    ).scalars())
    return items, total


def _load_runs(db: Session, project_id: uuid.UUID,
               run_ids: list[uuid.UUID]) -> list[TestRun]:
    runs = list(db.execute(
        select(TestRun).where(TestRun.id.in_(run_ids),
                              TestRun.project_id == project_id)
    ).scalars())
    if len(runs) != len(set(run_ids)):
        # Foreign or missing — indistinguishable by design (404).
        raise NotFoundError("Assessment not found for this project.")
    unfinished = [r for r in runs if r.status not in _REPORTABLE_RUN_STATUSES]
    if unfinished:
        raise ValidationError(
            "Reports can only be generated from completed assessments "
            f"({', '.join(sorted({r.status for r in unfinished}))} found)."
        )
    return sorted(runs, key=lambda r: r.created_at)


def _select_findings(db: Session, runs: list[TestRun],
                     finding_ids: list[uuid.UUID] | None,
                     settings: Settings) -> list[Finding]:
    run_ids = [r.id for r in runs]
    findings = list(db.execute(
        select(Finding).where(Finding.run_id.in_(run_ids))
        .order_by(Finding.created_at)
    ).scalars())
    # Severity rank for display order (critical → unrated).
    rank = {"critical": 0, "high": 1, "medium": 2, "low": 3,
            "informational": 4, None: 5, "": 5, "unrated": 5}
    findings.sort(key=lambda f: (rank.get(f.severity, 5), f.created_at))
    if finding_ids is not None:
        wanted = set(finding_ids)
        available = {f.id for f in findings}
        if not wanted.issubset(available):
            # Foreign or missing finding — indistinguishable (404).
            raise NotFoundError(
                "Finding not found for the selected assessments."
            )
        findings = [f for f in findings if f.id in wanted]
    if len(findings) > settings.report_max_findings:
        raise ValidationError(
            f"A report may include at most {settings.report_max_findings} "
            f"findings ({len(findings)} selected). Narrow the selection."
        )
    return findings


def _default_title(report_type: str, project: Project) -> str:
    label = TYPE_LABELS.get(report_type, "Security Assessment Report")
    return f"{label} — {project.name}"[:200]


def _artifact_filename(report_id: uuid.UUID, fmt: str) -> str:
    # Unpredictable: UUID stem, never a user-controlled name.
    return f"{report_id}.{fmt}"


def _storage_dir(settings: Settings, project_id: uuid.UUID) -> Path:
    directory = settings.report_storage_path / str(project_id)
    directory.mkdir(parents=True, exist_ok=True)
    return directory


def _write_artifacts(report: SecurityReport, snapshot: dict,
                     settings: Settings) -> dict:
    """Render all three formats from the snapshot; return artifact meta."""
    artifacts: dict[str, dict] = {}
    directory = _storage_dir(settings, report.project_id)
    payloads = {
        "pdf": pdf_gen.render(snapshot),
        "html": html_gen.render(snapshot),
        "json": json_gen.render(snapshot),
    }
    written: list[Path] = []
    try:
        for fmt, data in payloads.items():
            path = directory / _artifact_filename(report.id, fmt)
            path.write_bytes(data)
            written.append(path)
            artifacts[fmt] = {
                "file": path.name,
                "bytes": len(data),
                "sha256": hashlib.sha256(data).hexdigest(),
            }
    except Exception:
        for path in written:
            path.unlink(missing_ok=True)
        raise
    return artifacts


def create_report(db: Session, owner_id: uuid.UUID, project_id: uuid.UUID,
                  data: ReportCreate) -> SecurityReport:
    """Snapshot + render in one flow. Returns the persisted report."""
    settings = get_settings()
    project = _require_project(db, owner_id, project_id)
    if len(data.run_ids) > settings.report_max_runs:
        raise ValidationError(
            f"At most {settings.report_max_runs} assessments per report."
        )
    runs = _load_runs(db, project_id, data.run_ids)
    if data.report_type == "test_run" and len(runs) != 1:
        raise ValidationError(
            "A test-run report must select exactly one assessment."
        )
    findings = _select_findings(db, runs, data.finding_ids, settings)
    generated_by = db.get(User, owner_id)

    title = (data.title or _default_title(data.report_type, project)).strip()
    report = SecurityReport(
        project_id=project_id,
        report_type=data.report_type,
        title=title[:200],
        status="building",
        version=1,
        run_ids=[str(r.id) for r in runs],
        generated_at=datetime.now(timezone.utc),
        created_by=owner_id,
    )
    db.add(report)
    db.flush()  # report.id available for the snapshot

    snapshot = snapshot_mod.build_snapshot(
        db, report=report, project=project, report_type=data.report_type,
        runs=runs, findings=findings, generated_by=generated_by,
    )
    snapshot["metadata"]["selection"]["findingIds"] = [str(f.id) for f in findings]
    snapshot["metadata"]["schemaNote"] = (
        "Snapshot is immutable: rendering reads these copies only."
    )
    report.snapshot = snapshot
    report.snapshot_bytes = len(
        json.dumps(snapshot, default=str).encode("utf-8")
    )
    for ordinal, finding in enumerate(findings):
        db.add(ReportFindingSnapshot(
            report_id=report.id,
            finding_id=finding.id,
            ordinal=ordinal,
            payload=snapshot_mod.build_finding_payload(finding),
        ))
    db.flush()

    try:
        report.artifacts = _write_artifacts(report, snapshot, settings)
        report.status = "generated"
        report.error = ""
    except Exception as exc:  # rendering failure is persisted, not raised
        report.status = "failed"
        report.error = f"Artifact generation failed: {exc}"[:500]
    db.flush()

    audit_repo.record(
        db, user_id=owner_id, action="report.create",
        entity_type="security_report", entity_id=str(report.id),
        payload={
            "type": report.report_type,
            "status": report.status,
            "runIds": report.run_ids,
            "findingCount": len(findings),
        },
    )
    return report


def regenerate_report(db: Session, owner_id: uuid.UUID,
                      report_id: uuid.UUID) -> SecurityReport:
    """New version of an existing report, from CURRENT data, same scope."""
    parent = get_report(db, owner_id, report_id)
    selection = ((parent.snapshot or {}).get("metadata") or {}).get(
        "selection", {}
    )
    finding_ids = selection.get("findingIds")
    data = ReportCreate(
        report_type=parent.report_type,  # type: ignore[arg-type]
        title=parent.title,
        run_ids=[uuid.UUID(str(r)) for r in (parent.run_ids or [])],
        finding_ids=[uuid.UUID(str(f)) for f in finding_ids]
        if finding_ids else None,
    )
    if not data.run_ids:
        raise ConflictError(
            "This report has no assessment selection to regenerate from."
        )
    child = create_report(db, owner_id, parent.project_id, data)
    child.version = parent.version + 1
    child.parent_report_id = parent.id
    db.flush()
    audit_repo.record(
        db, user_id=owner_id, action="report.regenerate",
        entity_type="security_report", entity_id=str(child.id),
        payload={"parentReportId": str(parent.id), "version": child.version},
    )
    return child


def artifact_path(report: SecurityReport, fmt: str,
                  settings: Settings | None = None) -> Path:
    """Resolve an artifact path, refusing anything outside storage."""
    if fmt not in ARTIFACT_FORMATS:
        raise NotFoundError("Unknown report format.")
    meta = (report.artifacts or {}).get(fmt)
    if not meta or report.status != "generated":
        raise NotFoundError("This report format is not available.")
    settings = settings or get_settings()
    base = (settings.report_storage_path / str(report.project_id)).resolve()
    path = (base / str(meta.get("file", ""))).resolve()
    # Defence in depth: the resolved file must live under storage.
    if path.parent != base or not path.is_file():
        raise NotFoundError("Report artifact is not available.")
    return path


def download_name(report: SecurityReport, fmt: str) -> str:
    stem = "".join(
        c if c.isalnum() or c in "-_" else "-"
        for c in report.title.lower().replace(" ", "-")
    ).strip("-")[:60] or "report"
    return f"accessguard-{stem}-v{report.version}.{fmt}"


def report_formats(report: SecurityReport) -> list[str]:
    if report.status != "generated":
        return []
    return [f for f in ARTIFACT_FORMATS if f in (report.artifacts or {})]


def report_sizes(report: SecurityReport) -> dict[str, int]:
    return {
        fmt: int(meta.get("bytes", 0))
        for fmt, meta in (report.artifacts or {}).items()
        if fmt in ARTIFACT_FORMATS and isinstance(meta, dict)
    }


# Re-export for the schema version constant used by tests/docs.
SNAPSHOT_SCHEMA_VERSION = REPORT_SCHEMA_VERSION
ReportServiceType = ReportType  # typing aid
