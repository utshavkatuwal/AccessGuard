"""Phase 4 schemas: credentials, ownership, policies, runs, findings."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Literal

from pydantic import Field, field_validator

from app.schemas.common import CamelModel

# ── Credentials ─────────────────────────────────────────────────────────

CredentialAuthType = Literal["bearer", "cookie", "basic", "custom_header"]


class CredentialSet(CamelModel):
    """Write-only: the value is encrypted at rest and never returned."""

    auth_type: CredentialAuthType
    # bearer → token; cookie/custom_header → name+value; basic →
    # username+password. Shape validated per auth_type below.
    token: str | None = Field(default=None, max_length=8192)
    name: str | None = Field(default=None, max_length=64)
    value: str | None = Field(default=None, max_length=8192)
    username: str | None = Field(default=None, max_length=255)
    password: str | None = Field(default=None, max_length=4096)

    @field_validator("token", "name", "value", "username", "password")
    @classmethod
    def strip_blank(cls, v: str | None) -> str | None:
        return v.strip() if isinstance(v, str) and v.strip() else v

    def payload(self) -> dict:
        if self.auth_type == "bearer":
            if not self.token:
                raise ValueError("Bearer credentials require a token.")
            return {"token": self.token}
        if self.auth_type == "cookie":
            if not (self.name and self.value):
                raise ValueError("Cookie credentials require name and value.")
            return {"name": self.name, "value": self.value}
        if self.auth_type == "custom_header":
            if not (self.name and self.value):
                raise ValueError(
                    "Custom header credentials require name and value."
                )
            return {"name": self.name, "value": self.value}
        if not (self.username and self.password):
            raise ValueError("Basic credentials require username and password.")
        return {"username": self.username, "password": self.password}


class CredentialOut(CamelModel):
    """Metadata only — never contains the credential value."""

    identity_id: uuid.UUID
    auth_type: str
    configured: bool
    display_hint: str = ""
    updated_at: datetime | None = None


# ── Resource ownership ──────────────────────────────────────────────────


class OwnershipCreate(CamelModel):
    resource_class: str = Field(min_length=1, max_length=64)
    resource_identifier: str = Field(min_length=1, max_length=255)
    owner_identity_id: uuid.UUID
    parameter_name: str = Field(default="", max_length=64)
    allow_modification: bool = False


class OwnershipUpdate(CamelModel):
    owner_identity_id: uuid.UUID | None = None
    parameter_name: str | None = Field(default=None, max_length=64)
    allow_modification: bool | None = None


class OwnershipOut(CamelModel):
    id: uuid.UUID
    project_id: uuid.UUID
    resource_class: str
    resource_identifier: str
    owner_identity_id: uuid.UUID
    parameter_name: str
    allow_modification: bool
    created_at: datetime
    updated_at: datetime


# ── Authorization policies ──────────────────────────────────────────────


PolicyMode = Literal[
    "Owner & Role Matrix", "IDOR / BOLA Focus", "Vertical Escalation",
]


class RuleCreate(CamelModel):
    rule_kind: Literal["object_access", "function_access"]
    subject_type: Literal["any", "identity", "role"] = "any"
    subject_id: uuid.UUID | None = None
    effect: Literal["allow", "deny"] = "deny"
    required_role_id: uuid.UUID | None = None
    endpoint_ids: list[uuid.UUID] | None = None
    method: str = Field(default="", max_length=10)
    path_pattern: str = Field(default="", max_length=500)
    resource_class: str = Field(default="", max_length=64)
    priority: int = Field(default=0, ge=0, le=1000)

    @field_validator("method")
    @classmethod
    def upper_method(cls, v: str) -> str:
        return v.upper()


class RuleOut(CamelModel):
    id: uuid.UUID
    policy_id: uuid.UUID
    rule_kind: str
    subject_type: str
    subject_id: uuid.UUID | None
    effect: str
    required_role_id: uuid.UUID | None
    endpoint_ids: list | None
    method: str
    path_pattern: str
    resource_class: str
    priority: int
    created_at: datetime


class PolicyCreate(CamelModel):
    name: str = Field(min_length=1, max_length=100)
    description: str = Field(default="", max_length=2000)
    mode: PolicyMode = "Owner & Role Matrix"
    enabled: bool = True
    rules: list[RuleCreate] = Field(default_factory=list)


class PolicyUpdate(CamelModel):
    name: str | None = Field(default=None, min_length=1, max_length=100)
    description: str | None = Field(default=None, max_length=2000)
    mode: PolicyMode | None = None
    enabled: bool | None = None


class PolicyOut(CamelModel):
    id: uuid.UUID
    project_id: uuid.UUID
    name: str
    description: str
    mode: str
    enabled: bool
    rules: list[RuleOut] = Field(default_factory=list)
    created_at: datetime
    updated_at: datetime


# ── Test runs ───────────────────────────────────────────────────────────


class RunCreate(CamelModel):
    name: str = Field(default="", max_length=120)
    target_id: uuid.UUID
    endpoint_ids: list[uuid.UUID] = Field(default_factory=list)
    identity_ids: list[uuid.UUID] = Field(default_factory=list)
    policy_ids: list[uuid.UUID] = Field(default_factory=list)
    policy_mode: PolicyMode = "Owner & Role Matrix"
    modification_testing: bool = False


class CaseOut(CamelModel):
    id: uuid.UUID
    method: str
    path: str
    case_type: str
    subject_identity_id: uuid.UUID | None
    peer_identity_id: uuid.UUID | None
    resource_class: str
    resource_identifier: str
    expected: str
    control: bool
    status: str
    outcome: str
    detail: dict
    created_at: datetime


class RunOut(CamelModel):
    id: uuid.UUID
    project_id: uuid.UUID
    name: str
    status: str
    policy_mode: str
    config_snapshot: dict
    cases_total: int
    cases_completed: int
    counts: dict
    cancel_requested: bool
    error: str
    created_by: uuid.UUID | None
    started_at: datetime | None
    finished_at: datetime | None
    created_at: datetime
    updated_at: datetime


class RunDetailOut(RunOut):
    cases: list[CaseOut] = Field(default_factory=list)


# ── Findings ────────────────────────────────────────────────────────────


FindingStatus = Literal[
    "open", "confirmed", "in_remediation", "accepted_risk", "resolved",
    "false_positive",
]


class FindingOut(CamelModel):
    id: uuid.UUID
    project_id: uuid.UUID
    run_id: uuid.UUID | None
    case_id: uuid.UUID | None
    endpoint_id: uuid.UUID | None
    method: str
    path: str
    finding_type: str
    title: str
    description: str
    resource_class: str
    resource_identifier: str
    affected_identity_id: uuid.UUID | None
    affected_role: str
    expected_behavior: str
    observed_behavior: str
    evidence: dict
    confidence: str
    severity: str | None
    status: str
    remediation: str
    first_detected_at: datetime
    last_observed_at: datetime
    created_at: datetime
    updated_at: datetime
    # ── Phase 5 (all additive with defaults) ──────────────────────────
    assigned_to: uuid.UUID | None = None
    business_impact: str = ""
    severity_original: str | None = None
    severity_override: str | None = None
    severity_override_justification: str = ""
    severity_overridden_at: datetime | None = None
    duplicate_of: uuid.UUID | None = None


class FindingStatusUpdate(CamelModel):
    status: FindingStatus
    note: str = Field(default="", max_length=500)
