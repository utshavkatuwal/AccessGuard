"""Specification import endpoints (Phase 3).

Validate → preview → confirm → summary. Uploads are size- and type-checked
before parsing; nothing is written to disk and nothing is ever fetched
from a $ref URL.
"""

from __future__ import annotations

import uuid

from fastapi import APIRouter, File, Request, Response, UploadFile, status

from app.core.dependencies import CurrentUserDep, DbDep
from app.core.errors import AppError
from app.core.openapi_parser import MAX_SPEC_BYTES
from app.schemas.common import Page
from app.schemas.specification import (
    ImportSummaryOut,
    SpecPreviewOut,
    SpecImportTextRequest,
    SpecValidateRequest,
    SpecificationOut,
)
from app.services import spec_service

router = APIRouter(tags=["specifications"])

# Multipart bodies include boundaries/headers — allow slack over the
# document limit when pre-checking Content-Length.
_MULTIPART_SLACK = 1024 * 1024
_ALLOWED_CONTENT_TYPES = {
    "application/json", "text/plain", "text/yaml", "text/x-yaml",
    "application/yaml", "application/x-yaml", "application/octet-stream",
}


@router.post("/projects/{project_id}/specifications/validate",
             response_model=SpecPreviewOut)
def validate_specification(project_id: uuid.UUID, data: SpecValidateRequest,
                           user_id: CurrentUserDep, db: DbDep) -> SpecPreviewOut:
    preview = spec_service.validate_specification(
        db, user_id, project_id, data.content, data.filename)
    return SpecPreviewOut(**preview)


@router.post("/projects/{project_id}/specifications/text",
             response_model=ImportSummaryOut,
             status_code=status.HTTP_201_CREATED)
def import_specification_text(project_id: uuid.UUID, data: SpecImportTextRequest,
                              user_id: CurrentUserDep,
                              db: DbDep) -> ImportSummaryOut:
    summary = spec_service.import_specification(
        db, user_id, project_id, data.content, data.filename)
    return ImportSummaryOut(**summary)


@router.post("/projects/{project_id}/specifications",
             response_model=ImportSummaryOut,
             status_code=status.HTTP_201_CREATED)
def upload_specification(project_id: uuid.UUID, request: Request,
                         user_id: CurrentUserDep, db: DbDep,
                         file: UploadFile = File(...)) -> ImportSummaryOut:
    """File-upload import: validates type/size server-side, then imports."""
    content_type = (file.content_type or "").split(";")[0].strip().lower()
    if content_type and content_type not in _ALLOWED_CONTENT_TYPES:
        raise AppError(
            "unsupported_media_type",
            "Upload a .json, .yaml, or .yml specification file.",
            status_code=415)
    declared = request.headers.get("content-length")
    if declared and declared.isdigit() and (
            int(declared) > MAX_SPEC_BYTES + _MULTIPART_SLACK):
        raise AppError(
            "payload_too_large",
            f"Specification exceeds the {MAX_SPEC_BYTES // (1024 * 1024)} "
            "MiB upload limit.",
            status_code=413)
    # Read at most limit+1 bytes — an oversized body is never fully loaded.
    content = file.file.read(MAX_SPEC_BYTES + 1)
    summary = spec_service.import_specification(
        db, user_id, project_id, content, file.filename)
    return ImportSummaryOut(**summary)


@router.get("/projects/{project_id}/specifications",
            response_model=Page[SpecificationOut])
def list_specifications(project_id: uuid.UUID, user_id: CurrentUserDep,
                        db: DbDep) -> Page[SpecificationOut]:
    specs = spec_service.list_specifications(db, user_id, project_id)
    return Page[SpecificationOut](
        items=[SpecificationOut(**s) for s in specs], total=len(specs))


@router.get("/specifications/{specification_id}",
            response_model=SpecificationOut)
def get_specification(specification_id: uuid.UUID, user_id: CurrentUserDep,
                      db: DbDep) -> SpecificationOut:
    spec = spec_service.get_specification(db, user_id, specification_id)
    return SpecificationOut(**spec_service.specification_out(spec))


@router.delete("/specifications/{specification_id}",
               status_code=status.HTTP_204_NO_CONTENT)
def delete_specification(specification_id: uuid.UUID,
                         user_id: CurrentUserDep,
                         db: DbDep) -> Response:
    spec_service.delete_specification(db, user_id, specification_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
