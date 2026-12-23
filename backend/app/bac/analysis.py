"""Response comparison — evidence beyond the status code.

HTTP 200 alone is NEVER sufficient evidence of a vulnerability. This
module extracts comparison facts from observed responses:

- status_match: does the status agree with the expectation?
- resource_identity_matched: does the response body actually reference
  the resource identifier / owner subject that the probe should NOT have
  received? (strongest read-access evidence)
- sensitive_field_exposure: do sensitive-looking keys appear in a
  cross-owner response?
- similarity: normalized similarity between the cross-owner response and
  the owner's control response (same-resource payloads look alike).
- state_changed: for modification cases, does a pre/post GET differ in
  the way the modification would produce?

All outputs are JSON-safe and contain no credential material.
"""

from __future__ import annotations

import json
import re
from difflib import SequenceMatcher
from typing import Any

from app.bac.execution import ExecutionResult

SENSITIVE_KEY_RE = re.compile(
    r"(password|secret|token|ssn|social_security|credit_card|card_number|"
    r"api[_-]?key|private[_-]?key|authorization|bearer|passwd|pwd|"
    r"email|phone|address|dob|date_of_birth)",
    re.IGNORECASE,
)

_JSON_CACHE_LIMIT = 64 * 1024


def parse_json_body(body: str) -> Any | None:
    if not body or len(body) > _JSON_CACHE_LIMIT:
        return None
    try:
        return json.loads(body)
    except (ValueError, TypeError):
        return None


def _walk_strings(node: Any, out: list[str]) -> None:
    if isinstance(node, str):
        out.append(node)
    elif isinstance(node, dict):
        for value in node.values():
            _walk_strings(value, out)
    elif isinstance(node, list):
        for value in node:
            _walk_strings(value, out)


def _walk_keys(node: Any, out: list[str]) -> None:
    if isinstance(node, dict):
        for key, value in node.items():
            out.append(str(key))
            _walk_keys(value, out)
    elif isinstance(node, list):
        for value in node:
            _walk_keys(value, out)


def body_references(body: str, needle: str) -> bool:
    """True when the response body contains the exact identifier/subject."""
    if not needle:
        return False
    return needle in body


def sensitive_fields_exposed(body: str) -> list[str]:
    payload = parse_json_body(body)
    if payload is None:
        return []
    keys: list[str] = []
    _walk_keys(payload, keys)
    return sorted({k for k in keys if SENSITIVE_KEY_RE.search(k)})


def similarity(a: str, b: str) -> float:
    if not a or not b:
        return 0.0
    return round(SequenceMatcher(None, a, b).ratio(), 4)


def status_classifies_access(status: int | None) -> str:
    """Map a status to a coarse access signal.

    "success"      — server processed the request as an authenticated party
    "denied"       — authentication/authorization rejection (401/403)
    "hidden"       — resource concealed (404/410) — also a denial for
                     object-level tests (existence not disclosed)
    "redirect"     — not followed; recorded as evidence
    "client_error" — malformed request (400/405/415/422/…): NOT evidence
                     of authorization behavior either way
    "error"        — server-side failure (5xx): not evidence of anything
    """
    if status is None:
        return "error"
    if status in (401, 403):
        return "denied"
    if status in (404, 410):
        return "hidden"
    if 200 <= status < 300:
        return "success"
    if 300 <= status < 400:
        return "redirect"
    if 400 <= status < 500:
        return "client_error"
    return "error"


def compare(
    *,
    probe: ExecutionResult,
    control: ExecutionResult | None,
    expected: str,
    resource_identifier: str = "",
    owner_subject: str = "",
    probe_body: str | None = None,
) -> dict[str, Any]:
    """Build the comparison dict persisted with the evidence row."""
    probe_body = probe_body if probe_body is not None else probe.body_excerpt
    access_signal = status_classifies_access(probe.status)

    identity_needles = [n for n in (resource_identifier, owner_subject) if n]
    identity_matched = any(
        body_references(probe_body, needle) for needle in identity_needles
    )
    exposed = sensitive_fields_exposed(probe_body) if identity_matched or \
        access_signal == "success" else []

    control_body = control.body_excerpt if control else ""
    sim = similarity(probe_body, control_body) if control else None

    comparison: dict[str, Any] = {
        "expected": expected,
        "probe_status": probe.status,
        "probe_access_signal": access_signal,
        "status_match": (
            (expected == "allow" and access_signal == "success")
            or (expected == "deny" and access_signal in ("denied", "hidden"))
        ),
        "resource_identity_matched": identity_matched,
        "sensitive_fields": exposed,
        "similarity_to_control": sim,
        "control_status": control.status if control else None,
        "control_available": control is not None,
        "redirect_observed": probe.is_redirect,
        "probe_error_code": probe.error_code,
        "execution_ok": probe.ok,
    }
    if probe.scope_code:
        comparison["scope_blocked"] = probe.scope_code
    return comparison


def state_change_evidence(
    before: ExecutionResult | None, after: ExecutionResult | None
) -> dict[str, Any]:
    """Compare a resource before/after a modification attempt."""
    if before is None or after is None:
        return {"state_changed": None, "reason": "pre/post missing"}
    if before.status != after.status:
        return {
            "state_changed": True,
            "before_status": before.status,
            "after_status": after.status,
            "reason": "status changed around the modification",
        }
    before_json = parse_json_body(before.body_excerpt)
    after_json = parse_json_body(after.body_excerpt)
    if before_json is not None and after_json is not None:
        # Exact structural comparison when both bodies are JSON.
        changed = before_json != after_json
        return {
            "state_changed": changed,
            "before_status": before.status,
            "after_status": after.status,
            "method": "json_equality",
        }
    body_same = similarity(before.body_excerpt, after.body_excerpt) > 0.999
    return {
        "state_changed": not body_same,
        "before_status": before.status,
        "after_status": after.status,
        "before_similarity": similarity(before.body_excerpt,
                                        after.body_excerpt),
    }
