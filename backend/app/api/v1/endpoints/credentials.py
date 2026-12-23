"""Credential endpoints — write-only values, metadata-only reads."""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Response, status

from app.core.dependencies import CurrentUserDep, DbDep
from app.schemas.bac import CredentialOut, CredentialSet
from app.services import bac_service

router = APIRouter(tags=["credentials"])


@router.get(
    "/test-identities/{identity_id}/credential",
    response_model=CredentialOut,
)
def read_credential(identity_id: uuid.UUID, user_id: CurrentUserDep,
                    db: DbDep) -> CredentialOut:
    # Never returns the value — configured flag + masked hint only.
    return CredentialOut.model_validate(
        bac_service.get_credential(db, user_id, identity_id)
    )


@router.put(
    "/test-identities/{identity_id}/credential",
    response_model=CredentialOut,
)
def put_credential(identity_id: uuid.UUID, data: CredentialSet,
                   user_id: CurrentUserDep, db: DbDep) -> CredentialOut:
    return CredentialOut.model_validate(
        bac_service.set_credential(db, user_id, identity_id, data)
    )


@router.delete(
    "/test-identities/{identity_id}/credential",
    status_code=status.HTTP_204_NO_CONTENT,
)
def remove_credential(identity_id: uuid.UUID, user_id: CurrentUserDep,
                      db: DbDep) -> Response:
    bac_service.delete_credential(db, user_id, identity_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
