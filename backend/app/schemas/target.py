"""Authorized target configuration schemas."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Literal

from pydantic import Field, field_validator

from app.schemas.common import CamelModel

TargetScope = Literal["Strict Host", "Path Prefix", "Explicit Allowlist"]


def _check_url(value: str) -> str:
    if not value.lower().startswith(("http://", "https://")):
        raise ValueError("URL must start with http:// or https://")
    return value


class TargetCreate(CamelModel):
    target_name: str = Field(min_length=1, max_length=100)
    base_url: str = Field(min_length=1, max_length=500)
    description: str = Field(default="", max_length=500)
    target_scope: TargetScope = "Strict Host"
    allowed_paths: str = ""
    excluded_paths: str = ""
    # Per-target half of the two-layer local-target exception.
    local_target_approved: bool = False

    _check_base_url = field_validator("base_url")(_check_url)


class TargetUpdate(CamelModel):
    target_name: str | None = Field(default=None, min_length=1, max_length=100)
    base_url: str | None = Field(default=None, min_length=1, max_length=500)
    description: str | None = Field(default=None, max_length=500)
    target_scope: TargetScope | None = None
    allowed_paths: str | None = None
    excluded_paths: str | None = None
    local_target_approved: bool | None = None

    _check_base_url = field_validator("base_url")(_check_url)


class TargetOut(CamelModel):
    id: uuid.UUID
    project_id: uuid.UUID
    target_name: str
    base_url: str
    description: str
    target_scope: str
    allowed_paths: str
    excluded_paths: str
    local_target_approved: bool = False
    created_at: datetime
    updated_at: datetime
