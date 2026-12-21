"""API specification import schemas (Phase 3)."""

from __future__ import annotations

import uuid
from datetime import datetime

from pydantic import Field

from app.schemas.common import CamelModel


class SpecValidateRequest(CamelModel):
    """Client-supplied specification text to validate (paste or file read)."""

    content: str = Field(min_length=1)
    filename: str | None = Field(default=None, max_length=255)


class SpecImportTextRequest(CamelModel):
    """Confirm an import from pasted specification text."""

    content: str = Field(min_length=1)
    filename: str | None = Field(default=None, max_length=255)


class SecuritySchemeOut(CamelModel):
    key: str
    type: str = ""
    scheme: str = ""
    location: str = ""          # apiKey "in" (header/query/cookie)
    parameter_name: str = ""    # apiKey header/query parameter name


class SkippedOperationOut(CamelModel):
    path: str
    method: str
    reason: str


class SpecPreviewOut(CamelModel):
    """Validation result + import preview. Never persisted on its own."""

    valid: bool
    title: str = ""
    document_version: str = ""
    spec_version: str = ""
    spec_format: str = ""
    paths_count: int = 0
    operations_count: int = 0
    methods: list[str] = Field(default_factory=list)
    tags: list[str] = Field(default_factory=list)
    security_schemes: list[SecuritySchemeOut] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)
    skipped: list[SkippedOperationOut] = Field(default_factory=list)
    errors: list[str] = Field(default_factory=list)
    # True when identical content was already imported into this project.
    duplicate_content_hash: bool = False


class SpecificationOut(CamelModel):
    id: uuid.UUID
    project_id: uuid.UUID
    original_filename: str
    spec_version: str
    spec_format: str
    spec_title: str
    import_status: str
    content_hash: str
    operation_count: int
    endpoint_count: int = 0
    imported_at: datetime
    created_by: uuid.UUID | None = None


class ImportSummaryOut(CamelModel):
    """Result of a confirmed import — the transactional outcome."""

    specification: SpecificationOut
    total_operations: int
    new: int
    updated: int
    unchanged: int
    skipped: list[SkippedOperationOut] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)
