"""Specification import service (Phase 3).

Owns the import pipeline: decode → size/type guards → parse → validate →
persist specification + discovered endpoints in ONE transaction. Returns
understandable new/updated/unchanged/skipped counts. Endpoints absent from
a newer specification are never deleted.
"""

from __future__ import annotations

import hashlib
import os
import uuid
from typing import Any

from sqlalchemy.orm import Session

from app.core.errors import AppError, NotFoundError, ValidationError
from app.core.openapi_parser import (
    MAX_SPEC_BYTES,
    ParseResult,
    classify_operation,
    parse_specification,
)
from app.models.specification import ApiSpecification
from app.repositories import audit_repo, endpoint_repo, project_repo, spec_repo
from app.schemas.specification import SpecPreviewOut, SpecificationOut

_ALLOWED_EXTENSIONS = {".json", ".yaml", ".yml"}
# Metadata fields compared when diffing an imported operation against an
# existing endpoint. category is deliberately excluded: a user's manual
# classification choice survives re-imports.
_TRACKED_FIELDS = (
    "operation_id", "summary", "description", "tags", "security",
    "parameters", "request_body", "responses", "deprecated",
)


def _require_project(db: Session, owner_id: uuid.UUID,
                     project_id: uuid.UUID):
    project = project_repo.get_project(db, owner_id, project_id)
    if project is None:
        raise NotFoundError("Project not found.")
    return project


def _safe_filename(filename: str | None) -> str:
    """Validate extension and strip any directory components. The file is
    never written to disk — only the sanitized name is stored."""
    if not filename:
        return ""
    name = os.path.basename(filename.replace("\\", "/")).strip()
    if not name or ".." in name:
        raise AppError("unsupported_media_type",
                       "Invalid file name.", status_code=415)
    extension = os.path.splitext(name)[1].lower()
    if extension not in _ALLOWED_EXTENSIONS:
        raise AppError(
            "unsupported_media_type",
            "Unsupported file type. Upload a .json, .yaml, or .yml "
            "specification.",
            status_code=415)
    return name[:255]


def _decode(content: bytes | str) -> str:
    """Decode and enforce size limits. Returns text or raises."""
    if isinstance(content, bytes):
        try:
            text = content.decode("utf-8-sig")
        except UnicodeDecodeError:
            raise ValidationError("Specification must be UTF-8 encoded.")
    else:
        text = content.lstrip("﻿") if content.startswith("﻿") else content
    if not text.strip():
        raise ValidationError("Specification is empty.")
    if len(text.encode("utf-8")) > MAX_SPEC_BYTES:
        raise AppError(
            "payload_too_large",
            f"Specification exceeds the {MAX_SPEC_BYTES // (1024 * 1024)} "
            "MiB upload limit.",
            status_code=413)
    return text


def _content_hash(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def _security_scheme_list(schemes: dict[str, dict]) -> list[dict]:
    return [
        {
            "key": key,
            "type": str(entry.get("type", "")),
            "scheme": str(entry.get("scheme", "")),
            "location": str(entry.get("in", "")),
            "parameter_name": str(entry.get("name", "")),
        }
        for key, entry in schemes.items()
    ]


def _preview_dict(result: ParseResult, content_hash: str,
                  duplicate: bool) -> dict[str, Any]:
    return {
        "valid": result.ok,
        "title": result.title,
        "document_version": result.version,
        "spec_version": result.spec_version,
        "spec_format": result.spec_format,
        "paths_count": result.paths_count,
        "operations_count": len(result.operations),
        "methods": result.methods,
        "tags": result.tags,
        "security_schemes": _security_scheme_list(result.security_schemes),
        "warnings": result.warnings,
        "skipped": [dict(s) for s in result.skipped],
        "errors": result.errors,
        "duplicate_content_hash": duplicate,
    }


def validate_specification(db: Session, owner_id: uuid.UUID,
                           project_id: uuid.UUID, content: str,
                           filename: str | None) -> dict[str, Any]:
    """Parse + preview without persisting anything (Step 4–5 UX)."""
    _require_project(db, owner_id, project_id)
    _safe_filename(filename)
    text = _decode(content)
    result = parse_specification(text)
    content_hash = _content_hash(text)
    duplicate = spec_repo.find_by_content_hash(
        db, project_id, content_hash) is not None
    return _preview_dict(result, content_hash, duplicate)


def import_specification(db: Session, owner_id: uuid.UUID,
                         project_id: uuid.UUID, content: bytes | str,
                         filename: str | None) -> dict[str, Any]:
    """Confirm and persist an import. One transaction: any failure rolls
    back the specification and every endpoint together."""
    _require_project(db, owner_id, project_id)
    safe_name = _safe_filename(filename)
    text = _decode(content)
    result = parse_specification(text)
    if not result.ok:
        raise ValidationError("Specification could not be imported.",
                              details=result.errors)

    spec = spec_repo.create_specification(
        db,
        project_id=project_id,
        created_by=owner_id,
        original_filename=safe_name,
        spec_version=result.spec_version,
        spec_format=result.spec_format,
        spec_title=result.title or "Untitled specification",
        import_status="imported",
        content_hash=_content_hash(text),
        raw_content=text,
        operation_count=len(result.operations),
    )

    existing = {
        (e.method, e.path): e
        for e in endpoint_repo.list_project_endpoints(db, project_id)
    }
    counts = {"new": 0, "updated": 0, "unchanged": 0}

    for operation in result.operations:
        values = operation.to_dict()
        method = values.pop("method")
        path = values.pop("path")
        values["category"] = classify_operation(
            method, path, operation.operation_id, operation.tags)
        current = existing.get((method, path))
        if current is None:
            endpoint_repo.create_endpoint(
                db,
                project_id=project_id,
                specification_id=spec.id,
                method=method,
                path=path,
                discovery_source="openapi_import",
                **values,
            )
            counts["new"] += 1
            continue
        changed = {
            field: values[field]
            for field in _TRACKED_FIELDS
            if getattr(current, field) != values[field]
        }
        adopted = current.discovery_source != "openapi_import"
        if changed or adopted:
            changed["specification_id"] = spec.id
            changed["discovery_source"] = "openapi_import"
            endpoint_repo.apply_updates(db, current, changed)
            counts["updated"] += 1
        else:
            if current.specification_id != spec.id:
                # Unchanged, but now also present in this import — relink
                # without counting it as a change.
                current.specification_id = spec.id
                db.flush()
            counts["unchanged"] += 1

    audit_repo.record(
        db,
        user_id=owner_id,
        action="specification_imported",
        entity_type="specification",
        entity_id=spec.id,
        payload={
            "filename": safe_name,
            "operations": len(result.operations),
            "skipped": len(result.skipped),
            **counts,
        },
    )
    return _summary_dict(spec, result, counts)


def _summary_dict(spec: ApiSpecification, result: ParseResult,
                  counts: dict[str, int]) -> dict[str, Any]:
    return {
        "specification": specification_out(spec, endpoint_count=spec.operation_count),
        "total_operations": len(result.operations),
        "new": counts["new"],
        "updated": counts["updated"],
        "unchanged": counts["unchanged"],
        "skipped": [dict(s) for s in result.skipped],
        "warnings": result.warnings,
    }


def specification_out(spec: ApiSpecification, endpoint_count: int = 0) -> dict:
    out = SpecificationOut.model_validate(spec).model_dump()
    out["endpoint_count"] = endpoint_count
    return out


def list_specifications(db: Session, owner_id: uuid.UUID,
                        project_id: uuid.UUID) -> list[dict]:
    _require_project(db, owner_id, project_id)
    specs = spec_repo.list_specifications(db, owner_id, project_id)
    return [specification_out(s, getattr(s, "endpoint_count", 0)) for s in specs]


def get_specification(db: Session, owner_id: uuid.UUID,
                      specification_id: uuid.UUID) -> ApiSpecification:
    spec = spec_repo.get_specification(db, owner_id, specification_id)
    if spec is None:
        raise NotFoundError("Specification not found.")
    return spec


def delete_specification(db: Session, owner_id: uuid.UUID,
                         specification_id: uuid.UUID) -> None:
    spec = get_specification(db, owner_id, specification_id)
    audit_repo.record(
        db,
        user_id=owner_id,
        action="specification_deleted",
        entity_type="specification",
        entity_id=spec.id,
        payload={"filename": spec.original_filename},
    )
    spec_repo.delete_specification(db, spec)
