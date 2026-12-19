"""Test identity schemas (accounts belonging to the application under test)."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Literal

from pydantic import Field

from app.schemas.common import CamelModel, IdentifierEmail

AuthHeaderType = Literal["Bearer JWT", "Session Cookie", "API Key"]


class TestIdentityCreate(CamelModel):
    name: str = Field(min_length=2, max_length=48)
    email: IdentifierEmail
    role_id: uuid.UUID
    auth_header_type: AuthHeaderType = "Bearer JWT"
    subject_identifier: str = Field(min_length=2, max_length=48)
    notes: str = Field(default="", max_length=200)


class TestIdentityUpdate(CamelModel):
    name: str | None = Field(default=None, min_length=2, max_length=48)
    email: IdentifierEmail | None = None
    role_id: uuid.UUID | None = None
    auth_header_type: AuthHeaderType | None = None
    subject_identifier: str | None = Field(
        default=None, min_length=2, max_length=48
    )
    notes: str | None = Field(default=None, max_length=200)


class TestIdentityOut(CamelModel):
    id: uuid.UUID
    project_id: uuid.UUID
    name: str
    email: str
    role_id: uuid.UUID | None
    auth_header_type: str
    subject_identifier: str
    notes: str
    created_at: datetime
    updated_at: datetime
