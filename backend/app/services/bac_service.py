"""Phase 4 service layer: credentials, ownership, policies, runs, findings.

Ownership rules enforced here:
- Everything is scoped to the owner's projects (anti-IDOR on the
  platform side).
- Credential values are encrypted before persistence and are never part
  of any returned object.
- Run creation performs validation (authz, scope, config) before the run
  is enqueued as "pending"; the worker re-validates authoritatively.
- Cancellation only sets a flag; the worker observes it between cases.
"""

from __future__ import annotations

import uuid

from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.bac import credentials
from app.bac.scope import ScopeGate
from app.core.config import get_settings
from app.core.errors import (
    AppError,
    ConflictError,
    NotFoundError,
    ValidationError,
)
from app.models.endpoint import Endpoint
from app.models.finding import Finding
from app.models.identity import TestIdentity
from app.models.ownership import ResourceOwnership
from app.models.policy import AuthorizationPolicy, AuthorizationPolicyRule
from app.models.project import AuthorizedTarget, Project
from app.models.test_run import TestCase, TestRun
from app.repositories import audit_repo, project_repo
from app.schemas.bac import (
    CredentialSet,
    OwnershipCreate,
    OwnershipUpdate,
    PolicyCreate,
    PolicyUpdate,
    RuleCreate,
    RunCreate,
)
from urllib.parse import urlsplit


def _require_project(db: Session, owner_id: uuid.UUID,
                     project_id: uuid.UUID) -> Project:
    project = project_repo.get_project(db, owner_id, project_id)
    if project is None:
        raise NotFoundError("Project not found.")
    return project


def _require_identity(db: Session, owner_id: uuid.UUID,
                      identity_id: uuid.UUID) -> TestIdentity:
    identity = db.execute(
        select(TestIdentity)
        .options(selectinload(TestIdentity.credential))
        .join(Project, Project.id == TestIdentity.project_id)
        .where(TestIdentity.id == identity_id,
               Project.owner_id == owner_id)
    ).scalars().first()
    if identity is None:
        raise NotFoundError("Identity not found.")
    return identity


# ── Credentials ─────────────────────────────────────────────────────────


def set_credential(db: Session, owner_id: uuid.UUID,
                   identity_id: uuid.UUID,
                   data: CredentialSet) -> dict:
    identity = _require_identity(db, owner_id, identity_id)
    settings = get_settings()
    try:
        payload = data.payload()
    except ValueError as exc:
        raise ValidationError(str(exc)) from exc
    # Refuses (503) when CREDENTIALS_ENCRYPTION_KEY is unset — never a
    # plaintext fallback.
    try:
        encrypted = credentials.encrypt_payload(settings, payload)
    except credentials.CredentialEncryptionUnavailable as exc:
        raise AppError(
            "credential_encryption_unavailable", str(exc), 503,
        ) from exc

    from app.models.credential import TestIdentityCredential
    existing = db.execute(
        select(TestIdentityCredential).where(
            TestIdentityCredential.identity_id == identity.id
        )
    ).scalars().first()
    hint = credentials.mask_display(data.auth_type, payload)
    if existing is None:
        existing = TestIdentityCredential(
            identity_id=identity.id, auth_type=data.auth_type,
            encrypted_payload=encrypted, header_name=_header_name(data),
        )
        db.add(existing)
    else:
        existing.auth_type = data.auth_type
        existing.encrypted_payload = encrypted
        existing.header_name = _header_name(data)
    db.flush()
    # Audit records only metadata — never the value or the hint detail.
    audit_repo.record(
        db, user_id=owner_id, action="credential.configure",
        entity_type="test_identity", entity_id=str(identity.id),
        payload={"authType": data.auth_type},
    )
    return {
        "identity_id": identity.id,
        "auth_type": data.auth_type,
        "configured": True,
        "display_hint": hint,
        "updated_at": existing.updated_at,
    }


def _header_name(data: CredentialSet) -> str:
    if data.auth_type == "cookie":
        return data.name or ""
    if data.auth_type == "custom_header":
        return data.name or ""
    if data.auth_type == "basic":
        return data.username or ""
    return ""


def get_credential(db: Session, owner_id: uuid.UUID,
                   identity_id: uuid.UUID) -> dict:
    identity = _require_identity(db, owner_id, identity_id)
    from app.models.credential import TestIdentityCredential
    row = db.execute(
        select(TestIdentityCredential).where(
            TestIdentityCredential.identity_id == identity.id
        )
    ).scalars().first()
    if row is None:
        return {
            "identity_id": identity.id,
            "auth_type": "",
            "configured": False,
            "display_hint": "",
            "updated_at": None,
        }
    # Decrypt only to build a non-secret hint; value never leaves here.
    settings = get_settings()
    try:
        payload = credentials.decrypt_payload(settings, row.encrypted_payload)
        hint = credentials.mask_display(row.auth_type, payload)
    except (credentials.CredentialDecryptionError,
            credentials.CredentialEncryptionUnavailable):
        hint = "stored (not decryptable with current key)"
    return {
        "identity_id": identity.id,
        "auth_type": row.auth_type,
        "configured": True,
        "display_hint": hint,
        "updated_at": row.updated_at,
    }


def delete_credential(db: Session, owner_id: uuid.UUID,
                      identity_id: uuid.UUID) -> None:
    identity = _require_identity(db, owner_id, identity_id)
    from app.models.credential import TestIdentityCredential
    row = db.execute(
        select(TestIdentityCredential).where(
            TestIdentityCredential.identity_id == identity.id
        )
    ).scalars().first()
    if row is None:
        raise NotFoundError("No credential configured for this identity.")
    db.delete(row)
    audit_repo.record(
        db, user_id=owner_id, action="credential.delete",
        entity_type="test_identity", entity_id=str(identity.id),
        payload={},
    )


# ── Resource ownership ──────────────────────────────────────────────────


def list_ownerships(db: Session, owner_id: uuid.UUID,
                    project_id: uuid.UUID) -> list[ResourceOwnership]:
    _require_project(db, owner_id, project_id)
    return list(db.execute(
        select(ResourceOwnership)
        .where(ResourceOwnership.project_id == project_id)
        .order_by(ResourceOwnership.created_at)
    ).scalars())


def create_ownership(db: Session, owner_id: uuid.UUID, project_id: uuid.UUID,
                     data: OwnershipCreate) -> ResourceOwnership:
    _require_project(db, owner_id, project_id)
    owner = _require_identity(db, owner_id, data.owner_identity_id)
    if owner.project_id != project_id:
        raise ValidationError("Owner identity belongs to another project.")
    existing = db.execute(
        select(ResourceOwnership).where(
            ResourceOwnership.project_id == project_id,
            ResourceOwnership.resource_class == data.resource_class,
            ResourceOwnership.resource_identifier == data.resource_identifier,
        )
    ).scalars().first()
    if existing is not None:
        raise ConflictError(
            "ownership_exists",
            "An ownership record for this resource already exists.",
        )
    record = ResourceOwnership(
        project_id=project_id,
        resource_class=data.resource_class,
        resource_identifier=data.resource_identifier,
        owner_identity_id=data.owner_identity_id,
        parameter_name=data.parameter_name,
        allow_modification=data.allow_modification,
    )
    db.add(record)
    db.flush()
    audit_repo.record(
        db, user_id=owner_id, action="ownership.create",
        entity_type="resource_ownership", entity_id=str(record.id),
        payload={"resourceClass": data.resource_class,
                 "identifier": data.resource_identifier},
    )
    return record


def update_ownership(db: Session, owner_id: uuid.UUID, record_id: uuid.UUID,
                     data: OwnershipUpdate) -> ResourceOwnership:
    record = _get_ownership(db, owner_id, record_id)
    changes = data.model_dump(exclude_unset=True)
    if "owner_identity_id" in changes and changes["owner_identity_id"]:
        new_owner = _require_identity(db, owner_id, changes["owner_identity_id"])
        if new_owner.project_id != record.project_id:
            raise ValidationError("Owner identity belongs to another project.")
    for field, value in changes.items():
        if value is not None:
            setattr(record, field, value)
    db.flush()
    audit_repo.record(
        db, user_id=owner_id, action="ownership.update",
        entity_type="resource_ownership", entity_id=str(record.id),
        payload={"fields": sorted(changes)},
    )
    return record


def delete_ownership(db: Session, owner_id: uuid.UUID,
                     record_id: uuid.UUID) -> None:
    record = _get_ownership(db, owner_id, record_id)
    db.delete(record)
    audit_repo.record(
        db, user_id=owner_id, action="ownership.delete",
        entity_type="resource_ownership", entity_id=str(record_id),
        payload={},
    )


def _get_ownership(db: Session, owner_id: uuid.UUID,
                   record_id: uuid.UUID) -> ResourceOwnership:
    record = db.execute(
        select(ResourceOwnership)
        .join(Project, Project.id == ResourceOwnership.project_id)
        .where(ResourceOwnership.id == record_id,
               Project.owner_id == owner_id)
    ).scalars().first()
    if record is None:
        raise NotFoundError("Ownership record not found.")
    return record


# ── Authorization policies ──────────────────────────────────────────────


def list_policies(db: Session, owner_id: uuid.UUID,
                  project_id: uuid.UUID) -> list[AuthorizationPolicy]:
    _require_project(db, owner_id, project_id)
    return list(db.execute(
        select(AuthorizationPolicy)
        .options(selectinload(AuthorizationPolicy.rules))
        .where(AuthorizationPolicy.project_id == project_id)
        .order_by(AuthorizationPolicy.created_at)
    ).scalars())


def create_policy(db: Session, owner_id: uuid.UUID, project_id: uuid.UUID,
                  data: PolicyCreate) -> AuthorizationPolicy:
    _require_project(db, owner_id, project_id)
    policy = AuthorizationPolicy(
        project_id=project_id, name=data.name,
        description=data.description, mode=data.mode, enabled=data.enabled,
    )
    db.add(policy)
    db.flush()
    for rule_data in data.rules:
        _add_rule(db, policy, rule_data, owner_id)
    audit_repo.record(
        db, user_id=owner_id, action="policy.create",
        entity_type="authorization_policy", entity_id=str(policy.id),
        payload={"name": data.name, "ruleCount": len(data.rules)},
    )
    db.flush()
    db.refresh(policy)
    return policy


def update_policy(db: Session, owner_id: uuid.UUID, policy_id: uuid.UUID,
                  data: PolicyUpdate) -> AuthorizationPolicy:
    policy = _get_policy(db, owner_id, policy_id)
    changes = data.model_dump(exclude_unset=True)
    for field, value in changes.items():
        if value is not None:
            setattr(policy, field, value)
    db.flush()
    audit_repo.record(
        db, user_id=owner_id, action="policy.update",
        entity_type="authorization_policy", entity_id=str(policy.id),
        payload={"fields": sorted(changes)},
    )
    return policy


def delete_policy(db: Session, owner_id: uuid.UUID,
                  policy_id: uuid.UUID) -> None:
    policy = _get_policy(db, owner_id, policy_id)
    db.delete(policy)
    audit_repo.record(
        db, user_id=owner_id, action="policy.delete",
        entity_type="authorization_policy", entity_id=str(policy_id),
        payload={},
    )


def add_rule(db: Session, owner_id: uuid.UUID, policy_id: uuid.UUID,
             data: RuleCreate) -> AuthorizationPolicyRule:
    policy = _get_policy(db, owner_id, policy_id)
    rule = _add_rule(db, policy, data, owner_id)
    audit_repo.record(
        db, user_id=owner_id, action="policy.rule.add",
        entity_type="authorization_policy", entity_id=str(policy.id),
        payload={"kind": data.rule_kind},
    )
    db.flush()
    return rule


def delete_rule(db: Session, owner_id: uuid.UUID,
                rule_id: uuid.UUID) -> None:
    rule = db.execute(
        select(AuthorizationPolicyRule)
        .join(AuthorizationPolicy,
              AuthorizationPolicy.id == AuthorizationPolicyRule.policy_id)
        .join(Project,
              Project.id == AuthorizationPolicy.project_id)
        .where(AuthorizationPolicyRule.id == rule_id,
               Project.owner_id == owner_id)
    ).scalars().first()
    if rule is None:
        raise NotFoundError("Rule not found.")
    policy_id = rule.policy_id
    db.delete(rule)
    audit_repo.record(
        db, user_id=owner_id, action="policy.rule.delete",
        entity_type="authorization_policy", entity_id=str(policy_id),
        payload={"ruleId": str(rule_id)},
    )


def _add_rule(db: Session, policy: AuthorizationPolicy, data: RuleCreate,
              owner_id: uuid.UUID) -> AuthorizationPolicyRule:
    if data.subject_type in ("identity", "role") and data.subject_id is None:
        raise ValidationError("subjectId is required for this subject type.")
    if data.rule_kind == "function_access" and data.required_role_id:
        from app.models.role import TargetRole
        role = db.get(TargetRole, data.required_role_id)
        if role is None or role.project_id != policy.project_id:
            raise ValidationError("Role belongs to another project.")
    if data.endpoint_ids:
        found = list(db.execute(
            select(Endpoint.id).where(
                Endpoint.project_id == policy.project_id,
                Endpoint.id.in_(data.endpoint_ids),
            )
        ).scalars())
        if len(found) != len(set(data.endpoint_ids)):
            raise ValidationError("One or more endpoints are not in this "
                                 "project's inventory.")
    rule = AuthorizationPolicyRule(
        policy_id=policy.id,
        rule_kind=data.rule_kind,
        subject_type=data.subject_type,
        subject_id=data.subject_id,
        effect=data.effect,
        required_role_id=data.required_role_id,
        endpoint_ids=[str(e) for e in data.endpoint_ids]
        if data.endpoint_ids else None,
        method=data.method,
        path_pattern=data.path_pattern,
        resource_class=data.resource_class,
        priority=data.priority,
    )
    db.add(rule)
    db.flush()
    return rule


def _get_policy(db: Session, owner_id: uuid.UUID,
                policy_id: uuid.UUID) -> AuthorizationPolicy:
    policy = db.execute(
        select(AuthorizationPolicy)
        .options(selectinload(AuthorizationPolicy.rules))
        .join(Project, Project.id == AuthorizationPolicy.project_id)
        .where(AuthorizationPolicy.id == policy_id,
               Project.owner_id == owner_id)
    ).scalars().first()
    if policy is None:
        raise NotFoundError("Policy not found.")
    return policy


# ── Test runs ───────────────────────────────────────────────────────────


def create_run(db: Session, owner_id: uuid.UUID, project_id: uuid.UUID,
               data: RunCreate) -> TestRun:
    """Validate, then enqueue. Rejections happen BEFORE anything runs."""
    _require_project(db, owner_id, project_id)

    target = db.execute(
        select(AuthorizedTarget).where(
            AuthorizedTarget.id == data.target_id,
            AuthorizedTarget.project_id == project_id,
        )
    ).scalars().first()
    if target is None:
        raise NotFoundError("Authorized target not found for this project.")

    # ── Validation 1: scope (static + DNS) at creation time ──────────
    settings = get_settings()
    gate = ScopeGate(settings, target)
    static = gate.check_base()
    if static.blocked:
        raise ValidationError(
            f"Target URL fails scope enforcement: {static.message}"
        )
    parts = urlsplit(target.base_url)
    host = (parts.hostname or "").lower()
    port = parts.port or (443 if parts.scheme == "https" else 80)
    dynamic = gate.check_connection(host, port)
    if dynamic.blocked:
        raise ValidationError(
            f"Target address rejected by scope enforcement: {dynamic.message}"
        )

    # ── Validation 2: endpoints exist in this project ────────────────
    if data.endpoint_ids:
        endpoint_count = len(set(db.execute(
            select(Endpoint.id).where(
                Endpoint.project_id == project_id,
                Endpoint.id.in_(data.endpoint_ids),
            )
        ).scalars()))
        if endpoint_count != len(set(data.endpoint_ids)):
            raise ValidationError(
                "One or more selected endpoints are not in this project."
            )

    # ── Validation 3: identities + credentials exist ─────────────────
    identities: list[TestIdentity] = []
    if data.identity_ids:
        identities = list(db.execute(
            select(TestIdentity)
            .options(selectinload(TestIdentity.credential))
            .where(TestIdentity.project_id == project_id,
                   TestIdentity.id.in_(data.identity_ids))
        ).scalars())
        if len(identities) != len(set(data.identity_ids)):
            raise ValidationError(
                "One or more selected identities are not in this project."
            )
    else:
        identities = list(db.execute(
            select(TestIdentity)
            .options(selectinload(TestIdentity.credential))
            .where(TestIdentity.project_id == project_id)
        ).scalars())
    with_credential = [i for i in identities if i.credential is not None]
    if not with_credential:
        raise ValidationError(
            "No selected test identity has a configured credential. "
            "Configure at least one credential before running."
        )
    if not credentials_available(settings):
        raise AppError(
            "credential_encryption_unavailable",
            "Credential encryption is not configured on the server "
            "(CREDENTIALS_ENCRYPTION_KEY missing).",
            503,
        )

    # ── Validation 4: policies belong to the project ─────────────────
    if data.policy_ids:
        policy_count = len(set(db.execute(
            select(AuthorizationPolicy.id).where(
                AuthorizationPolicy.project_id == project_id,
                AuthorizationPolicy.id.in_(data.policy_ids),
            )
        ).scalars()))
        if policy_count != len(set(data.policy_ids)):
            raise ValidationError("One or more policies are not in this "
                                 "project.")

    run = TestRun(
        project_id=project_id,
        name=data.name or f"Run {_short_name()}",
        status="pending",
        policy_mode=data.policy_mode,
        config_snapshot={
            "target_id": str(target.id),
            "endpoint_ids": [str(e) for e in data.endpoint_ids],
            "identity_ids": [str(i) for i in data.identity_ids],
            "policy_ids": [str(p) for p in data.policy_ids],
            "modification_testing": data.modification_testing,
            "scope_validated_at": "creation",
            "target_base_url": target.base_url,
        },
        created_by=owner_id,
    )
    db.add(run)
    db.flush()
    audit_repo.record(
        db, user_id=owner_id, action="run.create",
        entity_type="test_run", entity_id=str(run.id),
        payload={"name": run.name, "targetId": str(target.id)},
    )
    return run


def credentials_available(settings) -> bool:
    return bool((settings.credentials_encryption_key or "").strip())


def _short_name() -> str:
    import time
    return time.strftime("%Y-%m-%d %H:%M")


def list_runs(db: Session, owner_id: uuid.UUID,
              project_id: uuid.UUID | None = None) -> list[TestRun]:
    stmt = (
        select(TestRun)
        .join(Project, Project.id == TestRun.project_id)
        .where(Project.owner_id == owner_id)
        .order_by(TestRun.created_at.desc())
    )
    if project_id is not None:
        stmt = stmt.where(TestRun.project_id == project_id)
    return list(db.execute(stmt).scalars())


def get_run(db: Session, owner_id: uuid.UUID, run_id: uuid.UUID) -> TestRun:
    run = db.execute(
        select(TestRun)
        .join(Project, Project.id == TestRun.project_id)
        .where(TestRun.id == run_id, Project.owner_id == owner_id)
    ).scalars().first()
    if run is None:
        raise NotFoundError("Run not found.")
    return run


def run_cases(db: Session, run_id: uuid.UUID) -> list[TestCase]:
    return list(db.execute(
        select(TestCase).where(TestCase.run_id == run_id)
        .order_by(TestCase.created_at)
    ).scalars())


def cancel_run(db: Session, owner_id: uuid.UUID,
               run_id: uuid.UUID) -> TestRun:
    run = get_run(db, owner_id, run_id)
    if run.status in ("completed", "completed_with_errors", "failed",
                      "cancelled"):
        raise ConflictError(
            "run_finished", "This run has already finished."
        )
    run.cancel_requested = True
    db.flush()
    audit_repo.record(
        db, user_id=owner_id, action="run.cancel_requested",
        entity_type="test_run", entity_id=str(run.id), payload={},
    )
    return run


# ── Findings ────────────────────────────────────────────────────────────


def list_findings(db: Session, owner_id: uuid.UUID,
                  project_id: uuid.UUID | None = None,
                  status_filter: str | None = None,
                  ) -> list[Finding]:
    stmt = (
        select(Finding)
        .join(Project, Project.id == Finding.project_id)
        .where(Project.owner_id == owner_id)
        .order_by(Finding.created_at.desc())
    )
    if project_id is not None:
        stmt = stmt.where(Finding.project_id == project_id)
    if status_filter:
        stmt = stmt.where(Finding.status == status_filter)
    return list(db.execute(stmt).scalars())


def get_finding(db: Session, owner_id: uuid.UUID,
                finding_id: uuid.UUID) -> Finding:
    finding = db.execute(
        select(Finding)
        .join(Project, Project.id == Finding.project_id)
        .where(Finding.id == finding_id, Project.owner_id == owner_id)
    ).scalars().first()
    if finding is None:
        raise NotFoundError("Finding not found.")
    return finding


def update_finding_status(db: Session, owner_id: uuid.UUID,
                          finding_id: uuid.UUID, new_status: str,
                          note: str = "") -> Finding:
    finding = get_finding(db, owner_id, finding_id)
    if finding.status == new_status:
        return finding
    old = finding.status
    finding.status = new_status
    db.flush()
    # Append-only workflow history (Phase 5) + audit trail. Execution
    # evidence is never touched by a status change.
    from app.models.finding_workflow import FindingStatusHistory

    db.add(FindingStatusHistory(
        finding_id=finding.id,
        event_type="status_change",
        previous_status=old,
        new_status=new_status,
        user_id=owner_id,
        detail={"note": note[:500]},
    ))
    audit_repo.record(
        db, user_id=owner_id, action="finding.status_change",
        entity_type="finding", entity_id=str(finding.id),
        payload={"from": old, "to": new_status, "note": note[:500]},
    )
    return finding


def list_findings_page(
    db: Session,
    owner_id: uuid.UUID,
    project_id: uuid.UUID | None = None,
    status_filter: str | None = None,
    page: int = 1,
    page_size: int = 50,
) -> tuple[list[Finding], int]:
    """Paginated variant of list_findings (Phase 5)."""
    base = (
        select(Finding)
        .join(Project, Project.id == Finding.project_id)
        .where(Project.owner_id == owner_id)
    )
    if project_id is not None:
        base = base.where(Finding.project_id == project_id)
    if status_filter:
        base = base.where(Finding.status == status_filter)
    total = len(db.execute(base).scalars().all())
    items = list(db.execute(
        base.order_by(Finding.created_at.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).scalars())
    return items, total
