"""Self-contained HTML report rendering (Phase 5).

Jinja2 runs with autoescaping ALWAYS on: every stored value (descriptions,
evidence, user metadata) is escaped, so no stored string can inject script
or executable markup. The template contains no JavaScript and loads no
external resources; the endpoint additionally serves it with a restrictive
Content-Security-Policy.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Callable

from jinja2 import Environment, FileSystemLoader, select_autoescape

TEMPLATE_DIR = Path(__file__).resolve().parent.parent / "templates"

# Sections each report type includes (spec §3 report sections).
SECTIONS_BY_TYPE: dict[str, set[str]] = {
    "full_assessment": {
        "cover_project", "executive_summary", "scope", "methodology",
        "testing_configuration", "limitations", "findings_summary",
        "vulnerabilities", "evidence", "retests", "appendix",
    },
    "technical_vulnerability": {
        "cover_project", "scope", "methodology", "testing_configuration",
        "limitations", "findings_summary", "vulnerabilities", "evidence",
        "retests", "appendix",
    },
    "executive_summary": {
        "cover_project", "executive_summary", "findings_summary", "appendix",
    },
    "remediation_focus": {
        "cover_project", "findings_summary", "vulnerabilities", "retests",
        "appendix",
    },
    "test_run": {
        "cover_project", "scope", "methodology", "testing_configuration",
        "limitations", "findings_summary", "vulnerabilities", "evidence",
        "retests", "appendix",
    },
}

TYPE_LABELS = {
    "full_assessment": "Full Security Assessment Report",
    "technical_vulnerability": "Technical Vulnerability Report",
    "executive_summary": "Executive Summary",
    "remediation_focus": "Remediation-Focused Report",
    "test_run": "Test-Run Report",
}

SEVERITY_ORDER = ["critical", "high", "medium", "low", "informational", "unrated"]


def _executive_summary(snapshot: dict[str, Any]) -> str:
    """Deterministic summary built ONLY from snapshot numbers."""
    summary = snapshot.get("summary", {})
    total = summary.get("total", 0)
    project = snapshot.get("project", {}).get("name", "the project")
    runs = snapshot.get("assessments", [])
    scope = snapshot.get("scope", {})
    by_severity = summary.get("bySeverity", {})
    parts: list[str] = []
    parts.append(
        f"AccessGuard assessed authorization behaviour for {project} across "
        f"{len(runs)} completed assessment(s), exercising "
        f"{scope.get('endpointCount', 0)} endpoint operation(s)."
    )
    if total == 0:
        parts.append(
            "No violations were confirmed within the tested scope. This is "
            "not evidence that the application is secure — testing was "
            "limited to the selected endpoints, identities, and policies, "
            "and untested areas remain unassessed."
        )
    else:
        sev_bits = [
            f"{by_severity[s]} {s}"
            for s in SEVERITY_ORDER
            if by_severity.get(s)
        ]
        parts.append(
            f"{total} finding(s) were confirmed with evidence beyond the "
            f"HTTP status code: " + ", ".join(sev_bits) + "."
        )
        by_status = summary.get("byStatus", {})
        openish = sum(
            by_status.get(s, 0)
            for s in ("open", "confirmed", "in_remediation")
        )
        parts.append(
            f"{openish} finding(s) currently await remediation; "
            f"{by_status.get('resolved', 0)} are marked resolved."
        )
    return " ".join(parts)


def render(snapshot: dict[str, Any]) -> bytes:
    """Render the snapshot to a standalone HTML document."""
    report_type = snapshot.get("report", {}).get("type", "full_assessment")
    included = SECTIONS_BY_TYPE.get(report_type, SECTIONS_BY_TYPE["full_assessment"])

    def section(name: str) -> bool:
        return name in included

    def evidence_json(value: Any) -> str:
        return json.dumps(value, indent=2, ensure_ascii=False, default=str)

    env = Environment(
        loader=FileSystemLoader(str(TEMPLATE_DIR)),
        autoescape=True,  # never disable — stored data must stay inert
        trim_blocks=True,
        lstrip_blocks=True,
    )
    template = env.get_template("report.html.j2")
    html = template.render(
        snapshot=snapshot,
        section=section,
        type_label=TYPE_LABELS.get(report_type, report_type),
        executive_summary=_executive_summary(snapshot),
        severity_order=SEVERITY_ORDER,
        evidence_json=evidence_json,
    )
    return html.encode("utf-8")
