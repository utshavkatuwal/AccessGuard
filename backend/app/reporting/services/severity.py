"""Transparent severity & confidence methodology (Phase 5).

Severity describes POTENTIAL IMPACT; confidence describes STRENGTH OF
EVIDENCE. The two are never conflated.

Severity is produced by the Phase 4 classifier (see
app.bac.classification.SEVERITY_BY_TYPE) from the nature of the confirmed
violation — never from an endpoint name or a bare status code. This module
documents that mapping, explains each classification from stored facts,
and implements the audited human-override workflow. Overrides never
rewrite `severity`, `severity_original`, or any historical record.

Categories (most → least severe):
  critical · high · medium · low · informational · unrated
`unrated` stays available whenever evidence is insufficient to classify.
"""

from __future__ import annotations

from datetime import datetime, timezone

from sqlalchemy.orm import Session

from app.models.finding import Finding
from app.models.finding_workflow import FindingStatusHistory
from app.models.user import User

SEVERITY_CATEGORIES = (
    "critical", "high", "medium", "low", "informational", "unrated",
)

# Machine classification basis — mirrors the Phase 4 classifier.
# Write-impacting confirmed violations are critical; read-impacting
# confirmed violations are high. Nothing else receives a severity.
SEVERITY_BY_TYPE = {
    "modification": "critical",
    "bola_idor": "high",
    "horizontal_escalation": "high",
    "vertical_escalation": "high",
    "missing_authorization": "high",
    "function_level": "high",
}

TYPE_LABELS = {
    "modification": "Unauthorized modification (write)",
    "bola_idor": "IDOR / BOLA (object-level read)",
    "horizontal_escalation": "Horizontal privilege escalation",
    "vertical_escalation": "Vertical privilege escalation",
    "missing_authorization": "Missing authentication / authorization",
    "function_level": "Function-level authorization gap",
}

METHODOLOGY_PARAGRAPHS = [
    "Severity and confidence are assessed independently. Severity "
    "estimates the potential impact of a confirmed violation; confidence "
    "describes how strongly the captured evidence supports that "
    "conclusion. A high-severity issue with weak evidence is reported as "
    "high severity with confidence 'potential' — the two are never "
    "merged into a single number.",
    "Severity is derived from the nature of the confirmed authorization "
    "violation, the confidentiality and integrity properties of the "
    "affected resource, the privilege level reached, and the practical "
    "exploitability demonstrated by the evidence (paired owner control, "
    "resource-identity match, verified state change, response "
    "similarity). Endpoint names and bare HTTP status codes are never "
    "used to assign severity.",
    "Confirmed write-impacting violations (unauthorized modification of "
    "stored data) are classified Critical. Confirmed read-impacting "
    "violations (object-level access, horizontal or vertical privilege "
    "escalation, missing authentication on a protected function) are "
    "classified High. No finding receives a severity unless the Phase 4 "
    "engine confirmed it with a passing positive control; findings "
    "without sufficient evidence remain Unrated.",
    "Human reviewers may override a severity when business context "
    "warrants it. Every override records the original machine value, the "
    "justification, the reviewer, and the timestamp, and is shown in the "
    "finding history and in generated reports. Historical severity "
    "values are never silently changed.",
    "Confidence is 'confirmed' when a positive control passed and the "
    "violation was reproduced with evidence beyond the status code "
    "(matched resource identity, exposed sensitive field names, verified "
    "state change, or near-identical response to the owner control), and "
    "'potential' when the signal exists but the confirming control did "
    "not complete.",
]


def effective_severity(finding: Finding) -> str:
    """Displayed severity: human override first, then machine value."""
    if finding.severity_override:
        return finding.severity_override
    if finding.severity:
        return finding.severity
    return "unrated"


def severity_rationale(finding: Finding) -> str:
    """Deterministic explanation built ONLY from persisted facts."""
    type_label = TYPE_LABELS.get(
        finding.finding_type, finding.finding_type.replace("_", " ")
    )
    base = SEVERITY_BY_TYPE.get(finding.finding_type, "unrated")
    parts = [
        f"{type_label} confirmed by the assessment engine; the machine "
        f"classification for this violation category is "
        f"'{base.upper() if base != 'unrated' else 'UNRATED'}'."
    ]
    comparison = (finding.evidence or {}).get("comparison") or {}
    if comparison.get("resource_identity_matched"):
        parts.append(
            "The response returned the protected resource's own identity "
            "to an unauthorized subject (confidentiality impact on that "
            "resource)."
        )
    if comparison.get("state_changed"):
        parts.append(
            "A state change was verified against the stored resource "
            "(integrity impact)."
        )
    if comparison.get("sensitive_fields"):
        parts.append(
            "Sensitive field names were exposed in the response: "
            + ", ".join(str(f) for f in comparison["sensitive_fields"][:8])
            + "."
        )
    if comparison.get("similarity_to_control") is not None:
        parts.append(
            "Response similarity to the authorized owner control: "
            f"{comparison['similarity_to_control']}."
        )
    parts.append(
        f"Confidence: {finding.confidence} — "
        + (
            "the paired positive control passed and the violation was "
            "reproduced with evidence beyond the status code."
            if finding.confidence == "confirmed"
            else "the confirming control did not complete; evidence is "
            "incomplete."
        )
    )
    if finding.severity_override:
        parts.append(
            f"Severity overridden to {finding.severity_override.upper()} "
            f"by a reviewer: {finding.severity_override_justification}"
        )
    elif not finding.severity:
        parts.append(
            "No severity assigned: evidence was insufficient to classify "
            "this observation (UNRATED)."
        )
    return " ".join(parts)


def apply_severity_override(
    db: Session,
    *,
    finding: Finding,
    user: User,
    severity: str,
    justification: str,
) -> Finding:
    """Audited human override. Preserves the machine value forever."""
    if severity not in SEVERITY_CATEGORIES:
        raise ValueError(f"Unknown severity category: {severity}")
    previous = effective_severity(finding)
    if finding.severity_original is None:
        finding.severity_original = finding.severity
    finding.severity_override = (
        None if severity == "unrated" else severity
    )
    finding.severity_override_justification = justification.strip()
    finding.severity_overridden_by = user.id
    finding.severity_overridden_at = datetime.now(timezone.utc)
    db.add(
        FindingStatusHistory(
            finding_id=finding.id,
            event_type="severity",
            previous_status=finding.status,
            new_status=finding.status,
            user_id=user.id,
            detail={
                "previousSeverity": previous,
                "newSeverity": severity,
                "machineSeverity": finding.severity_original,
                "justification": justification.strip(),
            },
        )
    )
    db.flush()
    return finding
