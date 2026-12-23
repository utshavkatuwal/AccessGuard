"""Authorization-policy endpoints (explicit expected-access rules)."""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Response, status

from app.core.dependencies import CurrentUserDep, DbDep
from app.schemas.bac import (
    PolicyCreate,
    PolicyOut,
    PolicyUpdate,
    RuleCreate,
    RuleOut,
)
from app.schemas.common import Page
from app.services import bac_service

router = APIRouter(tags=["authorization-policies"])


@router.get(
    "/projects/{project_id}/authorization-policies",
    response_model=Page[PolicyOut],
)
def list_policies(project_id: uuid.UUID, user_id: CurrentUserDep,
                  db: DbDep) -> Page[PolicyOut]:
    items = bac_service.list_policies(db, user_id, project_id)
    return Page[PolicyOut](
        items=[PolicyOut.model_validate(p) for p in items],
        total=len(items),
    )


@router.post(
    "/projects/{project_id}/authorization-policies",
    response_model=PolicyOut,
    status_code=status.HTTP_201_CREATED,
)
def create_policy(project_id: uuid.UUID, data: PolicyCreate,
                  user_id: CurrentUserDep, db: DbDep) -> PolicyOut:
    policy = bac_service.create_policy(db, user_id, project_id, data)
    return PolicyOut.model_validate(policy)


@router.patch(
    "/authorization-policies/{policy_id}", response_model=PolicyOut
)
def update_policy(policy_id: uuid.UUID, data: PolicyUpdate,
                  user_id: CurrentUserDep, db: DbDep) -> PolicyOut:
    policy = bac_service.update_policy(db, user_id, policy_id, data)
    return PolicyOut.model_validate(policy)


@router.delete(
    "/authorization-policies/{policy_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
def delete_policy(policy_id: uuid.UUID, user_id: CurrentUserDep,
                  db: DbDep) -> Response:
    bac_service.delete_policy(db, user_id, policy_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/authorization-policies/{policy_id}/rules",
    response_model=RuleOut,
    status_code=status.HTTP_201_CREATED,
)
def add_rule(policy_id: uuid.UUID, data: RuleCreate,
             user_id: CurrentUserDep, db: DbDep) -> RuleOut:
    rule = bac_service.add_rule(db, user_id, policy_id, data)
    return RuleOut.model_validate(rule)


@router.delete(
    "/authorization-policy-rules/{rule_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
def delete_rule(rule_id: uuid.UUID, user_id: CurrentUserDep,
                db: DbDep) -> Response:
    bac_service.delete_rule(db, user_id, rule_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
