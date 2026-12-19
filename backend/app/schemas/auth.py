"""Authentication request/response schemas."""

from __future__ import annotations

import uuid
from datetime import datetime

from pydantic import EmailStr, Field

from app.schemas.common import CamelModel


class RegisterRequest(CamelModel):
    username: str = Field(
        min_length=3, max_length=32, pattern=r"^[a-zA-Z0-9._-]+$"
    )
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)


class LoginRequest(CamelModel):
    username: str = Field(min_length=1, max_length=255)
    password: str = Field(min_length=1, max_length=128)


class UserOut(CamelModel):
    id: uuid.UUID
    username: str
    email: str
    created_at: datetime | None = None
    last_login_at: datetime | None = None


class AuthResponse(CamelModel):
    user: UserOut
