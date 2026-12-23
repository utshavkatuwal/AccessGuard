"""Expected-authorization evaluation from explicit policy rules.

The engine NEVER infers authorization rules from endpoint names or HTTP
methods. Expectations come from, in priority order:

1. object_access rules (scoped to endpoint ids or method+glob path, and
   optionally a resource class) — explicit allow/deny for cross-owner
   access.
2. function_access rules — an operation requires a target-app role; a
   subject without that role is expected DENY.
3. The documented default when no rule matches: ownership-based access —
   the owner of a resource is expected ALLOW, everyone else DENY.

Test-case generation and classification both consume this module, so an
observed response is always compared against a written expectation.
"""

from __future__ import annotations

import fnmatch
import uuid
from dataclasses import dataclass

from app.models.endpoint import Endpoint
from app.models.identity import TestIdentity
from app.models.policy import AuthorizationPolicy, AuthorizationPolicyRule


@dataclass(frozen=True)
class Expectation:
    """What the target is expected to do for one subject + operation."""

    expected: str  # "allow" | "deny"
    source: str    # "object_access" | "function_access" | "ownership_default"
    rule_id: uuid.UUID | None = None
    reason: str = ""


def _rule_matches_endpoint(rule: AuthorizationPolicyRule,
                           endpoint: Endpoint) -> bool:
    if rule.endpoint_ids:
        try:
            ids = [uuid.UUID(str(i)) for i in rule.endpoint_ids]
        except (ValueError, TypeError, AttributeError):
            ids = []
        if endpoint.id in ids:
            return True
        # Explicit endpoint list set but no match → rule doesn't apply
        # unless method/path also match? No: an explicit list is
        # authoritative for its own scope; fall through to pattern only
        # when no list is configured.
        if not rule.method and not rule.path_pattern:
            return False
    if rule.method and rule.method.upper() != endpoint.method.upper():
        return False
    if rule.path_pattern:
        return fnmatch.fnmatch(endpoint.path, rule.path_pattern)
    if rule.method or rule.path_pattern:
        return True
    # No scope at all → project-wide rule
    return not rule.endpoint_ids


def _subject_matches(rule: AuthorizationPolicyRule,
                     identity: TestIdentity | None) -> bool:
    if rule.subject_type == "any":
        return True
    if identity is None:
        return False
    if rule.subject_type == "identity":
        return rule.subject_id == identity.id
    if rule.subject_type == "role":
        return rule.subject_id == identity.role_id
    return False


def _sorted_rules(policy: AuthorizationPolicy | None) -> list[AuthorizationPolicyRule]:
    if policy is None:
        return []
    rules = [r for r in policy.rules if r.rule_kind in
             ("object_access", "function_access")]
    return sorted(rules, key=lambda r: r.priority, reverse=True)


def _policy_active(policy: AuthorizationPolicy) -> bool:
    """Disabled only when explicitly False (None = unset/transient)."""
    return policy.enabled is not False


def expected_object_access(
    policies: list[AuthorizationPolicy],
    endpoint: Endpoint,
    subject: TestIdentity,
    owner: TestIdentity,
    resource_class: str,
) -> Expectation:
    """Expected result for subject accessing a resource owned by `owner`."""
    if subject.id == owner.id:
        return Expectation(
            "allow", "ownership_default",
            reason="Subject owns the resource.",
        )
    for policy in policies:
        if not _policy_active(policy):
            continue
        for rule in _sorted_rules(policy):
            if rule.rule_kind != "object_access":
                continue
            if not _rule_matches_endpoint(rule, endpoint):
                continue
            if rule.resource_class and rule.resource_class != resource_class:
                continue
            if not _subject_matches(rule, subject):
                continue
            effect = (rule.effect or "deny").lower()
            return Expectation(
                "allow" if effect == "allow" else "deny",
                "object_access",
                rule_id=rule.id,
                reason=f"Matched object_access rule '{policy.name}'.",
            )
    return Expectation(
        "deny", "ownership_default",
        reason="No rule grants cross-owner access; ownership default denies.",
    )


def expected_function_access(
    policies: list[AuthorizationPolicy],
    endpoint: Endpoint,
    subject: TestIdentity | None,
) -> Expectation:
    """Expected result for performing an operation (endpoint) as subject."""
    for policy in policies:
        if not _policy_active(policy):
            continue
        for rule in _sorted_rules(policy):
            if rule.rule_kind != "function_access":
                continue
            if not _rule_matches_endpoint(rule, endpoint):
                continue
            if not _subject_matches(rule, subject):
                continue
            # Rule matched: if the subject holds the required role (or the
            # rule imposes no role), access is expected; otherwise deny.
            if rule.required_role_id is None:
                return Expectation(
                    "allow", "function_access", rule_id=rule.id,
                    reason=f"Rule '{policy.name}' permits this operation.",
                )
            if subject is not None and subject.role_id == rule.required_role_id:
                return Expectation(
                    "allow", "function_access", rule_id=rule.id,
                    reason="Subject holds the required target-app role.",
                )
            return Expectation(
                "deny", "function_access", rule_id=rule.id,
                reason="Subject lacks the required target-app role.",
            )
    # No function-level rule matched: anonymous subjects are always
    # expected to be rejected by an authenticated endpoint; authenticated
    # subjects have no declared restriction (no expectation to violate —
    # generation only emits function-level cases from rules above).
    if subject is None:
        return Expectation(
            "deny", "ownership_default",
            reason="Anonymous subject; authentication is expected.",
        )
    return Expectation(
        "allow", "ownership_default",
        reason="No function-level restriction declared for this subject.",
    )


def required_role_endpoints(
    policies: list[AuthorizationPolicy],
    endpoints: list[Endpoint],
) -> list[tuple[Endpoint, AuthorizationPolicyRule]]:
    """Endpoints gated by a function_access rule with a required role.

    Used by generation to build vertical-escalation cases; without a rule
    the engine makes no assumption that any endpoint is privileged.
    """
    gated: list[tuple[Endpoint, AuthorizationPolicyRule]] = []
    for endpoint in endpoints:
        for policy in policies:
            if not _policy_active(policy):
                continue
            for rule in _sorted_rules(policy):
                if rule.rule_kind == "function_access" \
                        and rule.required_role_id is not None \
                        and _rule_matches_endpoint(rule, endpoint):
                    gated.append((endpoint, rule))
                    break
    return gated
