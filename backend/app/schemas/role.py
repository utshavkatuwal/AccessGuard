"""Target-application role schemas."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Literal

from pydantic import Field

from app.schemas.common import CamelModel

PrivilegeLevel = Literal["Low", "Standard", "Elevated", "Admin"]


class RoleCreate(CamelModel):
    name: str = Field(min_length=2, max_length=48)
    privilege_level: PrivilegeLevel = "Standard"
    description: str = Field(default="", max_length=240)
    permissions_summary: str = Field(default="", max_length=240)


class RoleUpdate(CamelModel):
    name: str | None = Field(default=None, min_length=2, max_length=48)
    privilege_level: PrivilegeLevel | None = None
    description: str | None = Field(default=None, max_length=240)
    permissions_summary: str | None = Field(default=None, max_length=240)


class RoleOut(CamelModel):
    id: uuid.UUID
    project_id: uuid.UUID
    name: str
    privilege_level: str
    description: str
    permissions_summary: str
    created_at: datetime
    updated_at: datetime
