"""Test-case generation — explicit expectations, no inference from names.

Generates only what the project's configuration declares:

  A. object_level (BOLA/IDOR): an endpoint path parameter matches an
     explicit resource-ownership record. Non-owner subject → expected
     deny (unless an object_access policy rule grants access). Paired
     positive control: the owner → expected allow.
  B. horizontal: a same-role peer accesses the owner's resource →
     expected deny, plus owner control.
  C. vertical: an endpoint gated by a function_access rule with a
     required role, probed by a subject lacking that role → expected
     deny. Control: a subject holding the required role → expected allow.
  D. modification: PUT/PATCH against a peer-owned resource where the
     ownership record explicitly allows modification testing → expected
     deny. DELETE is NEVER generated. Control: owner → expected allow.
  E. missing_auth: anonymous probe of an endpoint that declares
     authentication requirements → expected deny. Control: authenticated
     owner → expected allow.

Every probe has a control; a failed control makes its probe inconclusive,
never a finding. Numeric identifiers are never assumed to be vulnerable —
only explicit ownership records drive resource tests.
"""

from __future__ import annotations

import re
import uuid

from app.models.endpoint import Endpoint
from app.models.identity import TestIdentity
from app.models.ownership import ResourceOwnership
from app.models.policy import AuthorizationPolicy
from app.models.test_run import TestCase
from app.bac import policies as policy_engine

_PARAM_RE = re.compile(r"\{([^}/]+)\}")
_SAFE_METHODS = {"GET", "HEAD", "OPTIONS"}
_MODIFY_METHODS = {"PUT", "PATCH"}  # DELETE deliberately excluded


def _path_params(path: str) -> list[str]:
    return _PARAM_RE.findall(path)


def _bind_path(path: str, param: str, value: str) -> str:
    return re.sub(r"\{" + re.escape(param) + r"\}", value, path)


def _match_ownership(
    endpoint: Endpoint, ownerships: list[ResourceOwnership]
) -> tuple[ResourceOwnership, str] | None:
    """Find an ownership record for a path parameter of this endpoint.

    Matching is explicit: parameter_name must equal the path parameter,
    or the resource_class must be a prefix of it (class "user" matches
    {user_id}). Nothing is inferred from the endpoint name.
    """
    params = _path_params(endpoint.path)
    for ownership in ownerships:
        candidates = [p for p in params if p == ownership.parameter_name]
        if not candidates and ownership.resource_class:
            candidates = [
                p for p in params
                if p == ownership.resource_class
                or p.startswith(ownership.resource_class + "_")
            ]
        if candidates:
            return ownership, candidates[0]
    return None


def _identity_by_id(identities: list[TestIdentity],
                    ident_id: uuid.UUID | None) -> TestIdentity | None:
    if ident_id is None:
        return None
    for identity in identities:
        if identity.id == ident_id:
            return identity
    return None


def _has_credential(identity: TestIdentity | None) -> bool:
    return identity is not None and identity.credential is not None


def _case(
    *, run_id: uuid.UUID, endpoint: Endpoint, case_type: str,
    expected: str, control: bool = False,
    subject: TestIdentity | None = None,
    peer: TestIdentity | None = None,
    resource_class: str = "", resource_identifier: str = "",
    bound_path: str | None = None, detail: dict | None = None,
) -> TestCase:
    return TestCase(
        run_id=run_id,
        endpoint_id=endpoint.id,
        method=endpoint.method,
        path=bound_path if bound_path is not None else endpoint.path,
        case_type=case_type,
        subject_identity_id=subject.id if subject else None,
        peer_identity_id=peer.id if peer else None,
        resource_class=resource_class,
        resource_identifier=resource_identifier,
        expected=expected,
        control=control,
        status="pending",
        detail=detail or {},
    )


def generate_cases(
    *,
    run_id: uuid.UUID,
    endpoints: list[Endpoint],
    identities: list[TestIdentity],
    ownerships: list[ResourceOwnership],
    policies: list[AuthorizationPolicy],
    selected_identity_ids: list[uuid.UUID],
    endpoint_ids: list[uuid.UUID],
    modification_testing: bool = False,
) -> list[TestCase]:
    """Build the full case list for a run. Deterministic, bounded."""
    selected = [
        i for i in identities
        if not selected_identity_ids or i.id in selected_identity_ids
    ]
    by_endpoint = {e.id: e for e in endpoints}
    targets = [
        by_endpoint[eid] for eid in endpoint_ids if eid in by_endpoint
    ] or list(endpoints)

    cases: list[TestCase] = []
    seen: set[tuple] = set()

    def add(case: TestCase) -> None:
        # DELETE is never generated, regardless of any flag.
        if case.method == "DELETE":
            return
        key = (
            case.case_type, case.endpoint_id, case.subject_identity_id,
            case.peer_identity_id, case.resource_identifier, case.control,
        )
        if key in seen:
            return
        if case.control or case.method in _SAFE_METHODS \
                or case.case_type in ("missing_auth", "vertical"):
            seen.add(key)
            cases.append(case)
        elif modification_testing and case.method in _MODIFY_METHODS:
            seen.add(key)
            cases.append(case)

    for endpoint in targets:
        params = _path_params(endpoint.path)
        matched = _match_ownership(endpoint, ownerships)
        bound: str | None = None
        ownership: ResourceOwnership | None = None
        if matched:
            ownership, param = matched
            bound = _bind_path(endpoint.path, param,
                               ownership.resource_identifier)
        # Endpoints with path parameters need an explicit ownership
        # binding; without one there is no concrete URL to request.
        url_ready = bool(bound) if params else True

        # ── A/B: object-level & horizontal (ownership-driven) ─────────
        if url_ready and ownership is not None and \
                endpoint.method in _SAFE_METHODS | _MODIFY_METHODS:
            owner = _identity_by_id(identities, ownership.owner_identity_id)
            if owner is not None and _has_credential(owner):
                # Positive control: owner accesses own resource → allow.
                add(_case(
                    run_id=run_id, endpoint=endpoint, case_type="object_level",
                    expected="allow", control=True, subject=owner, peer=owner,
                    resource_class=ownership.resource_class,
                    resource_identifier=ownership.resource_identifier,
                    bound_path=bound,
                    detail={"role": "positive_control",
                            "param": param,
                            "control_of": "probe"},
                ))
                for subject in selected:
                    if subject.id == owner.id or not _has_credential(subject):
                        continue
                    cross_expectation = policy_engine.expected_object_access(
                        policies, endpoint, subject, owner,
                        ownership.resource_class,
                    ).expected
                    add(_case(
                        run_id=run_id, endpoint=endpoint,
                        case_type="object_level",
                        expected=cross_expectation,
                        subject=subject, peer=owner,
                        resource_class=ownership.resource_class,
                        resource_identifier=ownership.resource_identifier,
                        bound_path=bound,
                        detail={"role": "probe", "param": param,
                                "cross_owner": subject.id != owner.id},
                    ))
                    # B — horizontal: peer with the SAME role as the owner.
                    if subject.role_id is not None \
                            and subject.role_id == owner.role_id:
                        add(_case(
                            run_id=run_id, endpoint=endpoint,
                            case_type="horizontal",
                            expected=cross_expectation,
                            subject=subject, peer=owner,
                            resource_class=ownership.resource_class,
                            resource_identifier=ownership.resource_identifier,
                            bound_path=bound,
                            detail={"role": "probe", "param": param,
                                    "same_role": True},
                        ))
                    # D — modification (explicit opt-in, never DELETE).
                    if (modification_testing
                            and ownership.allow_modification
                            and endpoint.method in _MODIFY_METHODS):
                        add(_case(
                            run_id=run_id, endpoint=endpoint,
                            case_type="modification",
                            expected=cross_expectation,
                            subject=subject, peer=owner,
                            resource_class=ownership.resource_class,
                            resource_identifier=ownership.resource_identifier,
                            bound_path=bound,
                            detail={"role": "probe", "param": param,
                                    "reversible": True},
                        ))

        # ── C: vertical escalation (rule-gated functions) ─────────────
        if url_ready:
            for gated_endpoint, rule in policy_engine.required_role_endpoints(
                policies, [endpoint]
            ):
                required_role_id = rule.required_role_id
                privileged = [
                    i for i in selected
                    if i.role_id == required_role_id and _has_credential(i)
                ]
                unprivileged = [
                    i for i in selected
                    if i.role_id != required_role_id and _has_credential(i)
                ]
                if not privileged or not unprivileged:
                    continue
                for subject in unprivileged:
                    add(_case(
                        run_id=run_id, endpoint=gated_endpoint,
                        case_type="vertical", expected="deny",
                        subject=subject, bound_path=bound,
                        detail={"role": "probe",
                                "required_role_id": str(required_role_id)},
                    ))
                add(_case(
                    run_id=run_id, endpoint=gated_endpoint,
                    case_type="vertical",
                    expected="allow", control=True, subject=privileged[0],
                    bound_path=bound,
                    detail={"role": "positive_control",
                            "required_role_id": str(required_role_id)},
                ))

        # ── E: missing authentication (only where required) ───────────
        declared_required = bool(
            (endpoint.security or {}).get("required")
        ) or endpoint.method not in _SAFE_METHODS
        if declared_required and url_ready:
            # The control must be a subject for which the endpoint is
            # expected to succeed: prefer the resource owner (bound
            # endpoints), then a role-privileged identity when a rule
            # gates this endpoint, then any credentialed identity.
            control_subject: TestIdentity | None = None
            if ownership is not None:
                maybe_owner = _identity_by_id(
                    identities, ownership.owner_identity_id
                )
                if maybe_owner is not None and _has_credential(maybe_owner):
                    control_subject = maybe_owner
            if control_subject is None:
                gated = policy_engine.required_role_endpoints(
                    policies, [endpoint]
                )
                if gated and gated[0][1].required_role_id is not None:
                    wanted = gated[0][1].required_role_id
                    control_subject = next(
                        (i for i in selected
                         if i.role_id == wanted and _has_credential(i)),
                        None,
                    )
            if control_subject is None:
                control_subject = next(
                    (i for i in selected if _has_credential(i)), None
                )
            if control_subject is not None:
                add(_case(
                    run_id=run_id, endpoint=endpoint,
                    case_type="missing_auth", expected="allow", control=True,
                    subject=control_subject, bound_path=bound,
                    detail={"role": "positive_control"},
                ))
                add(_case(
                    run_id=run_id, endpoint=endpoint,
                    case_type="missing_auth", expected="deny",
                    subject=None, bound_path=bound,
                    detail={"role": "probe"},
                ))

    return cases
