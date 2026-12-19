"""Shared schema building blocks."""

from __future__ import annotations

from typing import Annotated, Generic, TypeVar

from pydantic import BaseModel, ConfigDict, Field, alias_generators

T = TypeVar("T")

# Identity emails are identifiers of accounts in the target application, not
# deliverable addresses — accept reserved TLDs (.invalid/.test) that
# email-validator rejects for real registration emails.
IdentifierEmail = Annotated[
    str,
    Field(pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$",
          max_length=255),
]


class CamelModel(BaseModel):
    """Base model: camelCase JSON (matching the frontend) + ORM compatibility."""

    model_config = ConfigDict(
        from_attributes=True,
        alias_generator=alias_generators.to_camel,
        populate_by_name=True,
    )


class Page(CamelModel, Generic[T]):
    items: list[T]
    total: int = Field(ge=0)
