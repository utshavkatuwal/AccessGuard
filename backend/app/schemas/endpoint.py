"""Endpoint inventory schemas (Phase 3)."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Literal

from pydantic import Field, field_validator

from app.core.openapi_parser import normalize_path
from app.schemas.common import CamelModel

EndpointCategory = Literal[
    "authentication", "user_management", "resource_management",
    "administrative", "file_operations", "other",
]
HttpMethod = Literal[
    "GET", "PUT", "POST", "DELETE", "OPTIONS", "HEAD", "PATCH", "TRACE",
]
AuthFilter = Literal["required", "optional", "none"]
SourceFilter = Literal["openapi_import", "manual"]
SortField = Literal["path", "method", "category", "summary", "createdAt",
                    "updatedAt"]
SortOrder = Literal["asc", "desc"]


def _clean_tags(tags: list[str] | None) -> list[str] | None:
    if tags is None:
        return None
    cleaned = []
    for tag in tags:
        tag = tag.strip()[:64]
        if tag:
            cleaned.append(tag)
    if len(cleaned) > 32:
        raise ValueError("At most 32 tags are allowed.")
    return cleaned


class EndpointSummaryOut(CamelModel):
    """Inventory-list row — intentionally excludes the bulky request and
    response payloads; fetch a single endpoint for full detail."""

    id: uuid.UUID
    project_id: uuid.UUID
    specification_id: uuid.UUID | None = None
    method: str
    path: str
    operation_id: str | None = None
    summary: str
    category: str
    tags: list[str]
    security: dict
    deprecated: bool
    discovery_source: str
    updated_at: datetime


class EndpointOut(EndpointSummaryOut):
    description: str
    parameters: list[dict]
    request_body: dict | None = None
    responses: dict
    created_at: datetime


class EndpointUpdate(CamelModel):
    """Permitted metadata edits — method/path are identity, never editable."""

    category: EndpointCategory | None = None
    summary: str | None = Field(default=None, max_length=500)
    description: str | None = Field(default=None, max_length=4000)
    tags: list[str] | None = Field(default=None, max_length=32)

    _clean_tags = field_validator("tags")(_clean_tags)


class EndpointCreate(CamelModel):
    """Manually recorded endpoint (discovery_source = "manual")."""

    method: HttpMethod
    path: str = Field(min_length=1, max_length=500)
    summary: str = Field(default="", max_length=500)
    description: str = Field(default="", max_length=4000)
    tags: list[str] = Field(default_factory=list, max_length=32)
    category: EndpointCategory | None = None
    operation_id: str | None = Field(default=None, max_length=255)

    _clean_tags = field_validator("tags")(_clean_tags)

    @field_validator("path")
    @classmethod
    def _valid_path(cls, value: str) -> str:
        normalized = normalize_path(value)
        if normalized is None:
            raise ValueError(
                "Malformed path: must start with '/', contain no '..' "
                "segments, and use {param} placeholders.")
        return normalized


class EndpointInventorySummaryOut(CamelModel):
    """Owner-wide counts for the dashboard — no row data transferred."""

    total: int
    by_method: dict[str, int] = Field(default_factory=dict)
    by_category: dict[str, int] = Field(default_factory=dict)
