"""Classification — observed behavior against explicit expectation.

Outcome vocabulary (test_cases.outcome / test_evidence.classification):
    allowed             observed access matched an "allow" expectation
    denied              observed rejection matched a "deny" expectation
    confirmed_violation evidence beyond status proves the expectation
                        was violated (identity match, sensitive fields,
                        or verified state change)
    potential_weakness  expectation violated on status alone, or the
                        response is suspicious but lacks confirming
                        evidence — never severity-rated
    inconclusive        control failed, response was an error, a
                        redirect was not followed, or scope blocked the
                        probe
    execution_error     transport/timeout/HTTP client failure

Finding creation requires confirmed_violation on a probe whose paired
control passed. Severity is assigned only to confirmed findings, by the
documented matrix (write-impacting → critical, read → high).
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

from app.bac.analysis import status_classifies_access

FINDING_TYPES = {
    "object_level": "bola_idor",
    "horizontal": "horizontal_escalation",
    "vertical": "vertical_escalation",
    "missing_auth": "missing_authorization",
    "modification": "modification",
}

SEVERITY_BY_TYPE = {
    "modification": "critical",
    "bola_idor": "high",
    "horizontal_escalation": "high",
    "vertical_escalation": "high",
    "missing_authorization": "high",
    "function_level": "high",
}


@dataclass
class Classification:
    outcome: str
    detail: dict[str, Any] = field(default_factory=dict)
    create_finding: bool = False
    severity: str | None = None
    finding_type: str = ""
    title: str = ""
    description: str = ""
    observed: str = ""
    remediation: str = ""


def _strong_evidence(comparison: dict[str, Any]) -> list[str]:
    reasons: list[str] = []
    if comparison.get("resource_identity_matched"):
        reasons.append(
            "response body contains the protected resource identifier/"
            "owner subject"
        )
    if comparison.get("sensitive_fields"):
        fields = ", ".join(comparison["sensitive_fields"][:6])
        reasons.append(f"response exposes sensitive fields: {fields}")
    if comparison.get("state_changed"):
        reasons.append("state change verified by pre/post comparison")
    if comparison.get("similarity_to_control") is not None and \
            comparison["similarity_to_control"] >= 0.9:
        reasons.append(
            "payload is ≥90% similar to the owner's control response"
        )
    return reasons


def _title_for(case_type: str, method: str, path: str) -> str:
    labels = {
        "object_level": "Object-level authorization bypass",
        "horizontal": "Horizontal privilege escalation",
        "vertical": "Vertical privilege escalation",
        "missing_auth": "Missing authentication",
        "modification": "Unauthorized state modification",
        "function_level": "Function-level authorization bypass",
    }
    label = labels.get(case_type, "Authorization violation")
    return f"{label}: {method} {path}"


def classify_probe(
    *,
    case_type: str,
    expected: str,
    comparison: dict[str, Any],
    control_passed: bool | None,
    method: str = "",
    path: str = "",
) -> Classification:
    """Classify one probe. `control_passed` None means no control ran."""
    # Failed control → inconclusive, never a finding.
    if control_passed is False:
        return Classification(
            "inconclusive",
            detail={"reason": "positive control failed; probe cannot be "
                              "interpreted"},
        )

    if not comparison.get("execution_ok"):
        code = comparison.get("probe_error_code", "")
        if code in ("scope_blocked",) or comparison.get("scope_blocked"):
            return Classification(
                "inconclusive",
                detail={"reason": "scope gate blocked the probe",
                        "scope_code": comparison.get("scope_blocked", code)},
            )
        if code:
            return Classification(
                "execution_error",
                detail={"reason": "request failed before a response",
                        "error_code": code},
            )
        return Classification(
            "inconclusive", detail={"reason": "no response observed"}
        )

    signal = comparison.get("probe_access_signal", "error")
    if signal == "redirect":
        return Classification(
            "inconclusive",
            detail={"reason": "redirect observed; redirects are never "
                              "followed",
                    "location": comparison.get("location")},
        )
    if signal == "error" and not comparison.get("status_match"):
        return Classification(
            "inconclusive",
            detail={"reason": "server error; not evidence of authorization "
                              "behavior",
                    "status": comparison.get("probe_status")},
        )

    evidence_reasons = _strong_evidence(comparison)

    if expected == "allow":
        if signal == "success":
            return Classification(
                "allowed",
                detail={"reason": "observed access matched expectation"},
            )
        # Control-probe failing an allow expectation: inconclusive.
        return Classification(
            "inconclusive",
            detail={"reason": "expected allow but observed "
                              f"'{signal}'",
                    "status": comparison.get("probe_status")},
        )

    # expected == "deny"
    if signal in ("denied", "hidden"):
        return Classification(
            "denied",
            detail={"reason": "target rejected the request as expected",
                    "status": comparison.get("probe_status")},
        )
    if signal == "success":
        if evidence_reasons:
            finding_type = FINDING_TYPES.get(case_type, "missing_authorization")
            severity = SEVERITY_BY_TYPE.get(finding_type, "high")
            observed = (
                f"Request {method} {path} succeeded for a subject that "
                f"should have been denied. Evidence: "
                + "; ".join(evidence_reasons) + "."
            )
            return Classification(
                "confirmed_violation",
                detail={"reason": "deny expectation violated with evidence "
                                  "beyond status",
                        "evidence_reasons": evidence_reasons},
                create_finding=True,
                severity=severity,
                finding_type=finding_type,
                title=_title_for(case_type, method, path),
                description=(
                    "The target application returned a successful response "
                    "for an authorization context that the configured "
                    "policy expects to be rejected. Confirmation is based "
                    "on response content, not the status code alone."
                ),
                observed=observed,
                remediation=_remediation(finding_type),
            )
        return Classification(
            "potential_weakness",
            detail={"reason": "deny expectation violated on status alone; "
                              "no corroborating evidence in the response",
                    "evidence_reasons": evidence_reasons},
        )
    return Classification(
        "inconclusive",
        detail={"reason": f"unexpected access signal '{signal}'",
                "status": comparison.get("probe_status")},
    )


def _remediation(finding_type: str) -> str:
    base = (
        "Enforce authorization checks on every request server-side: "
        "verify the authenticated subject may access the specific object "
        "or perform the specific function, deny by default, and re-check "
        "on each state-changing operation."
    )
    if finding_type == "missing_authorization":
        return (
            "Require authentication for this endpoint and apply the same "
            "authorization checks used elsewhere: " + base
        )
    if finding_type == "modification":
        return (
            "Verify object ownership before applying any state change, and "
            "reject cross-owner writes: " + base
        )
    return base
