"""Security report endpoints (Phase 5) — create, list, inspect, download.

Security properties:
  * every route is owner-scoped (foreign reports → 404);
  * downloads stream from the storage directory through this API only —
    there is no static/public report path;
  * artifact filenames are server-generated UUIDs; download filenames
    are sanitized Content-Disposition values;
  * downloads and generations are audit-logged; no filesystem path is
    ever serialized in a response.
"""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Query
from fastapi.responses import FileResponse

from app.core.config import get_settings
from app.core.dependencies import CurrentUserDep, DbDep
from app.reporting.schemas import ReportCreate, ReportDetailOut, ReportOut
from app.reporting.services import report as report_service
from app.repositories import audit_repo
from app.schemas.common import Page

router = APIRouter(tags=["reports"])

CONTENT_TYPES = {
    "pdf": "application/pdf",
    "html": "text/html; charset=utf-8",
    "json": "application/json",
}


def _out(report) -> ReportOut:
    return ReportOut(
        id=report.id,
        project_id=report.project_id,
        report_type=report.report_type,
        title=report.title,
        status=report.status,
        version=report.version,
        parent_report_id=report.parent_report_id,
        run_ids=report.run_ids or [],
        formats=report_service.report_formats(report),
        artifact_sizes=report_service.report_sizes(report),
        snapshot_bytes=report.snapshot_bytes,
        error=report.error or "",
        generated_at=report.generated_at,
        created_by=report.created_by,
        created_at=report.created_at,
        updated_at=report.updated_at,
    )


@router.get("/projects/{project_id}/reports", response_model=Page[ReportOut])
def list_reports(
    project_id: uuid.UUID, user_id: CurrentUserDep, db: DbDep,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=25, ge=1, le=100, alias="pageSize"),
) -> Page[ReportOut]:
    items, total = report_service.list_reports(
        db, user_id, project_id, page, page_size,
    )
    return Page[ReportOut](items=[_out(r) for r in items], total=total)


@router.post("/projects/{project_id}/reports", response_model=ReportOut,
             status_code=201)
def create_report(project_id: uuid.UUID, data: ReportCreate,
                  user_id: CurrentUserDep, db: DbDep) -> ReportOut:
    report = report_service.create_report(db, user_id, project_id, data)
    return _out(report)


@router.get("/reports/{report_id}", response_model=ReportDetailOut)
def get_report(report_id: uuid.UUID, user_id: CurrentUserDep,
               db: DbDep) -> ReportDetailOut:
    report = report_service.get_report(db, user_id, report_id)
    base = _out(report)
    return ReportDetailOut(**base.model_dump(), snapshot=report.snapshot or {})


@router.post("/reports/{report_id}/regenerate", response_model=ReportOut)
def regenerate_report(report_id: uuid.UUID, user_id: CurrentUserDep,
                      db: DbDep) -> ReportOut:
    child = report_service.regenerate_report(db, user_id, report_id)
    return _out(child)


@router.get("/reports/{report_id}/download")
def download_report(report_id: uuid.UUID,
                    user_id: CurrentUserDep, db: DbDep,
                    fmt: str = Query(default="pdf",
                                      pattern="^(pdf|html|json)$"),
                    ) -> FileResponse:
    report = report_service.get_report(db, user_id, report_id)
    path = report_service.artifact_path(report, fmt, get_settings())
    audit_repo.record(
        db, user_id=user_id, action="report.download",
        entity_type="security_report", entity_id=str(report.id),
        payload={"format": fmt},
    )
    return FileResponse(
        path,
        media_type=CONTENT_TYPES[fmt],
        filename=report_service.download_name(report, fmt),
        headers={
            "Content-Disposition":
                f'attachment; filename="{report_service.download_name(report, fmt)}"',
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": "no-store",
        },
    )
