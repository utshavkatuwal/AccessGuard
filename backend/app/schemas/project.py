"""Project schemas."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Literal

from pydantic import Field, field_validator

from app.schemas.common import CamelModel

Environment = Literal["Development", "Staging", "Sandbox"]


def _check_url(value: str | None) -> str | None:
    if value in (None, ""):
        return None
    if not value.lower().startswith(("http://", "https://")):
        raise ValueError("Target URL must begin with http:// or https://")
    return value


class ProjectCreate(CamelModel):
    name: str = Field(min_length=2, max_length=64)
    description: str = Field(default="", max_length=240)
    target_url: str | None = Field(default=None, max_length=500)
    environment: Environment = "Sandbox"
    scope_summary: str = Field(default="", max_length=120)

    _normalize_url = field_validator("target_url")(_check_url)


class ProjectUpdate(CamelModel):
    name: str | None = Field(default=None, min_length=2, max_length=64)
    description: str | None = Field(default=None, max_length=240)
    target_url: str | None = Field(default=None, max_length=500)
    environment: Environment | None = None
    scope_summary: str | None = Field(default=None, max_length=120)

    _normalize_url = field_validator("target_url")(_check_url)


class ProjectOut(CamelModel):
    id: uuid.UUID
    name: str
    description: str
    target_url: str | None
    environment: str
    scope_summary: str
    created_at: datetime
    updated_at: datetime
