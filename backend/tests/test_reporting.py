"""Phase 5 backend tests: reporting, lifecycle, correlation, retest,
analytics — snapshot immutability, redaction, injection safety,
ownership (404), downloads, and honest empty states.

All report content is seeded from persisted rows; assertions check that
exports contain exactly that data (and never secrets).
"""

from __future__ import annotations

import json
import uuid
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import text

from tests.conftest import BrowserClient, create_project, login, register


# ── Fixtures & helpers ──────────────────────────────────────────────────


@pytest.fixture(autouse=True)
def _report_storage(tmp_path, monkeypatch):
    """Keep generated artifacts inside pytest's tmp dir."""
    from app.core.config import get_settings

    monkeypatch.setattr(
        get_settings(), "report_storage_dir", str(tmp_path / "reports")
    )


def _setup(client: BrowserClient) -> dict:
    register(client)
    login(client)
    return create_project(client)


@contextmanager
def _second_user():
    from app.main import app

    other = BrowserClient(app, base_url="http://localhost:5173")
    register(other, username="mallory", email="mallory@example.com",
             password="anothersecret1")
    login(other, username="mallory", password="anothersecret1")
    try:
        yield other
    finally:
        other.close()


def _user_id(db, username: str = "alice") -> uuid.UUID:
    return db.execute(text(
        "SELECT id FROM users WHERE username = :u"
    ), {"u": username}).scalar()


def _seed_target(db, project_id: str, base_url: str = "https://demo.invalid"):
    from app.models.project import AuthorizedTarget

    target = AuthorizedTarget(
        project_id=uuid.UUID(project_id),
        target_name="Demo",
        base_url=base_url,
        allowed_paths="/api/*",
        excluded_paths="/api/admin/*",
    )
    db.add(target)
    db.commit()
    return target


def _seed_endpoint(db, project_id: str, method: str = "GET",
                   path: str = "/api/users/{id}"):
    from app.models.endpoint import Endpoint

    endpoint = Endpoint(
        project_id=uuid.UUID(project_id), method=method, path=path,
        discovery_source="manual",
    )
    db.add(endpoint)
    db.commit()
    return endpoint


def _seed_run(db, project_id: str, *, name: str = "Run 1",
              status: str = "completed",
              config: dict | None = None,
              created_by: uuid.UUID | None = None) -> "object":
    from app.models.test_run import TestRun

    run = TestRun(
        project_id=uuid.UUID(project_id),
        name=name,
        status=status,
        config_snapshot=config if config is not None else {
            "endpoint_ids": [], "identity_ids": [], "policy_ids": [],
            "modification_testing": False,
        },
        created_by=created_by or _user_id(db),
        cases_total=2,
        cases_completed=2 if status.startswith("completed") else 0,
        counts={"allowed": 1, "denied": 1, "confirmed": 0, "potential": 0,
                "inconclusive": 0, "errors": 0, "total": 2},
        started_at=datetime.now(timezone.utc) - timedelta(minutes=30),
        finished_at=(datetime.now(timezone.utc)
                     if status.startswith("completed") else None),
    )
    db.add(run)
    db.commit()
    return run


def _seed_case(db, run, endpoint, *, control: bool = False,
               outcome: str = "denied", status: str = "complete",
               case_type: str = "object_level", expected: str = "deny",
               path: str | None = None):
    from app.models.test_run import TestCase

    case = TestCase(
        run_id=run.id,
        endpoint_id=endpoint.id if endpoint else None,
        method=endpoint.method if endpoint else "GET",
        path=path or (endpoint.path if endpoint else "/api/x"),
        case_type=case_type,
        expected=expected,
        control=control,
        status=status,
        outcome=outcome,
    )
    db.add(case)
    db.commit()
    return case


def _seed_finding(db, project_id: str, *, run_id=None, endpoint_id=None,
                  method: str = "GET", path: str = "/api/users/2",
                  finding_type: str = "bola_idor",
                  title: str = "Object-level authorization bypass",
                  status: str = "open", severity: str | None = "high",
                  confidence: str = "confirmed",
                  evidence: dict | None = None,
                  description: str = "cross-owner read confirmed with paired control",
                  first_detected_at: datetime | None = None,
                  resource_identifier: str = "usr_…0042",
                  **extra):
    from app.models.finding import Finding

    finding = Finding(
        project_id=uuid.UUID(project_id),
        run_id=uuid.UUID(str(run_id)) if run_id else None,
        endpoint_id=uuid.UUID(str(endpoint_id)) if endpoint_id else None,
        method=method, path=path,
        finding_type=finding_type,
        title=title,
        description=description,
        resource_class="user",
        resource_identifier=resource_identifier,
        affected_role="alice (member)",
        expected_behavior="Expected: deny",
        observed_behavior="Observed successful access (status 200)",
        evidence=evidence if evidence is not None else
        {"comparison": {"probe_status": 200}},
        confidence=confidence, severity=severity, status=status,
        remediation="Enforce object-level authorization.",
        **extra,
    )
    if first_detected_at is not None:
        finding.first_detected_at = first_detected_at
        finding.last_observed_at = first_detected_at
    db.add(finding)
    db.commit()
    return finding


def _create_report(client, project_id: str, run_ids: list[str],
                   report_type: str = "full_assessment",
                   **extra) -> dict:
    response = client.post(
        f"/api/v1/projects/{project_id}/reports",
        json={"reportType": report_type, "runIds": run_ids, **extra},
    )
    return response.status_code, response.json()


# ── Report generation & snapshot immutability ───────────────────────────


def test_report_generation_produces_all_three_formats(client, db):
    project = _setup(client)
    run = _seed_run(db, project["id"])
    _seed_endpoint(db, project["id"])

    code, report = _create_report(client, project["id"], [str(run.id)])
    assert code == 201, report
    assert report["status"] == "generated"
    assert sorted(report["formats"]) == ["html", "json", "pdf"]
    assert report["artifactSizes"]["pdf"] > 1000
    assert report["artifactSizes"]["html"] > 1000
    assert report["artifactSizes"]["json"] > 0
    assert report["error"] == ""
    # No filesystem path ever leaks.
    assert "data/reports" not in json.dumps(report)
    assert "/tmp" not in json.dumps(report)


def test_report_snapshot_contains_only_persisted_facts(client, db):
    project = _setup(client)
    run = _seed_run(db, project["id"], name="Assessment Alpha")
    finding = _seed_finding(db, project["id"], run_id=run.id)

    code, report = _create_report(client, project["id"], [str(run.id)])
    assert code == 201

    detail = client.get(f"/api/v1/reports/{report['id']}").json()
    snapshot = detail["snapshot"]
    assert snapshot["schemaVersion"] == "1.0"
    assert snapshot["project"]["name"] == project["name"]
    assert [a["name"] for a in snapshot["assessments"]] == ["Assessment Alpha"]
    assert snapshot["summary"]["total"] == 1
    assert snapshot["summary"]["bySeverity"]["high"] == 1
    snap_finding = snapshot["findings"][0]
    assert snap_finding["id"] == str(finding.id)
    assert snap_finding["title"] == finding.title
    assert snap_finding["severity"] == "high"
    assert "severityRationale" in snap_finding
    # Methodology and limitations are documented, not invented per-finding.
    assert snapshot["methodology"]["severityAndConfidence"]
    assert snapshot["limitations"]
    assert snapshot["scope"]["endpointCount"] >= 0


def test_report_snapshot_is_immutable_after_finding_edits(client, db):
    project = _setup(client)
    run = _seed_run(db, project["id"])
    finding = _seed_finding(db, project["id"], run_id=run.id)

    code, report = _create_report(client, project["id"], [str(run.id)])
    assert code == 201

    # Mutate the live finding aggressively.
    resp = client.patch(
        f"/api/v1/findings/{finding.id}",
        json={"status": "resolved", "note": "fixed in release 9"},
    )
    assert resp.status_code == 200
    finding.title = "RETITLED AFTER REPORT"
    finding.severity = "low"
    db.commit()

    detail = client.get(f"/api/v1/reports/{report['id']}").json()
    snap = detail["snapshot"]["findings"][0]
    assert snap["title"] == "Object-level authorization bypass"
    assert snap["severity"] == "high"
    assert snap["status"] == "open"

    # Per-finding snapshot rows are unchanged too.
    row = db.execute(text(
        "SELECT payload FROM report_finding_snapshots "
        "WHERE report_id = :rid"
    ), {"rid": report["id"]}).scalar()
    assert row["title"] == "Object-level authorization bypass"
    assert row["severity"] == "high"


def test_report_regeneration_creates_new_version_keeps_original(client, db):
    project = _setup(client)
    run = _seed_run(db, project["id"])
    _seed_finding(db, project["id"], run_id=run.id)

    code, original = _create_report(client, project["id"], [str(run.id)])
    assert code == 201

    # Regenerate from current data → new version, same lineage.
    resp = client.post(
        f"/api/v1/reports/{original['id']}/regenerate"
    )
    assert resp.status_code == 200
    child = resp.json()
    assert child["version"] == 2
    assert child["parentReportId"] == original["id"]
    assert child["status"] == "generated"

    # Original row still v1 and still generated.
    orig_detail = client.get(f"/api/v1/reports/{original['id']}").json()
    assert orig_detail["version"] == 1
    assert orig_detail["status"] == "generated"


def test_report_requires_completed_runs(client, db):
    project = _setup(client)
    running = _seed_run(db, project["id"], status="running")
    code, body = _create_report(client, project["id"], [str(running.id)])
    assert code == 400
    assert body["error"]["code"] == "validation_error"


def test_test_run_report_requires_exactly_one_run(client, db):
    project = _setup(client)
    run_a = _seed_run(db, project["id"], name="A")
    run_b = _seed_run(db, project["id"], name="B")
    code, body = _create_report(
        client, project["id"], [str(run_a.id), str(run_b.id)],
        report_type="test_run",
    )
    assert code == 400
    assert "exactly one" in body["error"]["message"]


def test_report_of_foreign_project_is_404(client, db):
    project = _setup(client)
    run = _seed_run(db, project["id"])
    with _second_user() as second:
        # Foreign project id → 404 on create.
        resp = second.post(
            f"/api/v1/projects/{project['id']}/reports",
            json={"reportType": "full_assessment", "runIds": [str(run.id)]},
        )
        assert resp.status_code == 404


def test_report_detail_and_download_are_owner_scoped(client, db):
    project = _setup(client)
    run = _seed_run(db, project["id"])
    code, report = _create_report(client, project["id"], [str(run.id)])
    assert code == 201

    with _second_user() as second:
        assert second.get(
            f"/api/v1/reports/{report['id']}"
        ).status_code == 404
        assert second.get(
            f"/api/v1/reports/{report['id']}/download?fmt=pdf"
        ).status_code == 404
        listing = second.get(
            f"/api/v1/projects/{project['id']}/reports"
        )
        assert listing.status_code == 404


def test_reports_listing_paginates_and_scopes(client, db):
    project = _setup(client)
    run = _seed_run(db, project["id"])
    for _ in range(3):
        code, _r = _create_report(client, project["id"], [str(run.id)])
        assert code == 201
    page = client.get(
        f"/api/v1/projects/{project['id']}/reports?page=1&pageSize=2"
    ).json()
    assert page["total"] == 3
    assert len(page["items"]) == 2


# ── Downloads ───────────────────────────────────────────────────────────


def test_download_pdf_html_json(client, db):
    project = _setup(client)
    run = _seed_run(db, project["id"])
    code, report = _create_report(client, project["id"], [str(run.id)])
    assert code == 201

    pdf = client.get(f"/api/v1/reports/{report['id']}/download?fmt=pdf")
    assert pdf.status_code == 200
    assert pdf.headers["content-type"].startswith("application/pdf")
    assert "attachment" in pdf.headers["content-disposition"]
    assert pdf.content[:5] == b"%PDF-"

    html = client.get(f"/api/v1/reports/{report['id']}/download?fmt=html")
    assert html.status_code == 200
    assert "<!DOCTYPE html>" in html.text
    assert "<script" not in html.text  # no JS in report documents

    raw = client.get(f"/api/v1/reports/{report['id']}/download?fmt=json")
    assert raw.status_code == 200
    parsed = json.loads(raw.text)
    assert parsed["schemaVersion"] == "1.0"
    assert parsed["report"]["type"] == "full_assessment"


def test_download_rejects_unknown_format(client, db):
    project = _setup(client)
    run = _seed_run(db, project["id"])
    code, report = _create_report(client, project["id"], [str(run.id)])
    assert code == 201
    resp = client.get(
        f"/api/v1/reports/{report['id']}/download?fmt=exe"
    )
    assert resp.status_code == 422


def test_download_is_audited(client, db):
    project = _setup(client)
    run = _seed_run(db, project["id"])
    code, report = _create_report(client, project["id"], [str(run.id)])
    assert code == 201
    client.get(f"/api/v1/reports/{report['id']}/download?fmt=json")
    audit = db.execute(text(
        "SELECT metadata FROM audit_events "
        "WHERE action = 'report.download' ORDER BY id DESC LIMIT 1"
    )).fetchone()
    assert audit is not None
    assert audit[0]["format"] == "json"


def test_unauthenticated_download_is_401(client, db):
    project = _setup(client)
    run = _seed_run(db, project["id"])
    code, report = _create_report(client, project["id"], [str(run.id)])
    assert code == 201
    client.cookies.clear()
    resp = client.get(
        f"/api/v1/reports/{report['id']}/download?fmt=pdf"
    )
    assert resp.status_code == 401


# ── Redaction & injection safety ────────────────────────────────────────


def test_exports_never_contain_secret_values(client, db):
    project = _setup(client)
    run = _seed_run(db, project["id"])
    secret_token = "tok-supersecretvalue99"
    _seed_finding(
        db, project["id"], run_id=run.id,
        evidence={
            "comparison": {
                "probe_status": 200,
                "authorization": f"Bearer {secret_token}",
                "password": "hunter2-should-never-appear",
                "cookie": "sessionid=abcdef123456",
                "api_key": "sk-live-999999",
            },
            "response_excerpt": f"Welcome back, token {secret_token}",
        },
    )
    code, report = _create_report(client, project["id"], [str(run.id)])
    assert code == 201

    for fmt in ("json", "html", "pdf"):
        resp = client.get(
            f"/api/v1/reports/{report['id']}/download?fmt={fmt}"
        )
        assert resp.status_code == 200
        blob = resp.content.decode("utf-8", errors="ignore")
        assert secret_token not in blob, f"token leaked in {fmt}"
        assert "hunter2-should-never-appear" not in blob
        assert "sessionid=abcdef123456" not in blob
        assert "sk-live-999999" not in blob
        if fmt in ("json", "html"):
            assert "[REDACTED]" in blob


def test_html_export_escapes_stored_markup(client, db):
    project = _setup(client)
    run = _seed_run(db, project["id"])
    evil_title = '<script>alert("pwned")</script>Evil finding'
    _seed_finding(
        db, project["id"], run_id=run.id,
        title=evil_title,
        description='<img src=x onerror="alert(1)"> description',
        evidence={"comparison": {"note": "</script><script>bad()</script>"}},
    )
    code, report = _create_report(client, project["id"], [str(run.id)])
    assert code == 201

    html = client.get(
        f"/api/v1/reports/{report['id']}/download?fmt=html"
    ).text
    assert "<script>alert" not in html
    assert "<img src=x" not in html
    assert "&lt;script&gt;" in html

    pdf = client.get(
        f"/api/v1/reports/{report['id']}/download?fmt=pdf"
    ).content
    assert pdf[:5] == b"%PDF-"
    # The literal injected tag never appears raw in the PDF content stream.
    assert b"<script>alert" not in pdf


def test_json_export_schema_is_versioned_and_complete(client, db):
    project = _setup(client)
    run = _seed_run(db, project["id"], name="Schema Run")
    finding = _seed_finding(db, project["id"], run_id=run.id)
    code, report = _create_report(client, project["id"], [str(run.id)])
    assert code == 201

    doc = json.loads(client.get(
        f"/api/v1/reports/{report['id']}/download?fmt=json"
    ).text)
    for key in ("schemaVersion", "generatedAt", "report", "project",
                "assessments", "scope", "methodology", "summary",
                "findings", "limitations", "metadata"):
        assert key in doc, f"missing {key}"
    assert doc["metadata"]["selection"]["runIds"] == [str(run.id)]
    assert doc["findings"][0]["id"] == str(finding.id)
    assert doc["findings"][0]["remediation"]
    # No credential material fields anywhere in the document.
    blob = json.dumps(doc).lower()
    assert '"password"' not in blob.replace('"password": "[redacted]"', "")
    assert "credentialvalue" not in blob


# ── Finding lifecycle (Phase 5) ─────────────────────────────────────────


def test_status_change_writes_history_row(client, db):
    project = _setup(client)
    finding = _seed_finding(db, project["id"])
    resp = client.patch(
        f"/api/v1/findings/{finding.id}",
        json={"status": "in_remediation", "note": "sprint 12"},
    )
    assert resp.status_code == 200
    assert resp.json()["status"] == "in_remediation"

    row = db.execute(text(
        "SELECT previous_status, new_status, user_id, detail "
        "FROM finding_status_history WHERE finding_id = :fid "
        "ORDER BY created_at DESC LIMIT 1"
    ), {"fid": finding.id}).fetchone()
    assert row is not None
    assert row[0] == "open"
    assert row[1] == "in_remediation"
    assert row[2] == _user_id(db)
    assert row[3]["note"] == "sprint 12"


def test_status_change_never_touches_evidence(client, db):
    project = _setup(client)
    evidence = {"comparison": {"probe_status": 200, "execution_id": "e-1"}}
    finding = _seed_finding(db, project["id"], evidence=evidence)
    client.patch(f"/api/v1/findings/{finding.id}",
                 json={"status": "resolved", "note": "shipped"})
    db.expire_all()
    from app.models.finding import Finding

    fresh = db.get(Finding, finding.id)
    assert fresh.evidence == evidence
    assert fresh.status == "resolved"


def test_invalid_status_is_422(client, db):
    project = _setup(client)
    finding = _seed_finding(db, project["id"])
    resp = client.patch(f"/api/v1/findings/{finding.id}",
                        json={"status": "banana"})
    assert resp.status_code == 422


def test_assignment_roundtrip_and_validation(client, db):
    project = _setup(client)
    finding = _seed_finding(db, project["id"])
    owner = _user_id(db)

    resp = client.put(f"/api/v1/findings/{finding.id}/assign",
                      json={"assigneeId": str(owner)})
    assert resp.status_code == 200
    assert resp.json()["assignedTo"] == str(owner)

    # Single-actor RBAC: only the project owner may be assigned.
    with _second_user() as second:
        other_id = _user_id(db, "mallory")
        bad = second.put(f"/api/v1/findings/{finding.id}/assign",
                         json={"assigneeId": str(other_id)})
        assert bad.status_code in (400, 404)

    # Unassign.
    resp = client.put(f"/api/v1/findings/{finding.id}/assign",
                      json={"assigneeId": None})
    assert resp.status_code == 200
    assert resp.json()["assignedTo"] is None


def test_notes_and_history_listing(client, db):
    project = _setup(client)
    finding = _seed_finding(db, project["id"])
    resp = client.post(f"/api/v1/findings/{finding.id}/notes",
                       json={"note": "waiting on backend team"})
    assert resp.status_code == 200
    assert resp.json()["eventType"] == "note"

    history = client.get(f"/api/v1/findings/{finding.id}/history").json()
    assert len(history) >= 1
    assert history[0]["detail"]["note"] == "waiting on backend team"
    assert history[0]["username"] == "alice"
    assert history[0]["createdAt"]


def test_history_is_owner_scoped(client, db):
    project = _setup(client)
    finding = _seed_finding(db, project["id"])
    with _second_user() as second:
        assert second.get(
            f"/api/v1/findings/{finding.id}/history"
        ).status_code == 404
        assert second.post(
            f"/api/v1/findings/{finding.id}/notes",
            json={"note": "intrusion attempt"},
        ).status_code == 404
        assert second.put(
            f"/api/v1/findings/{finding.id}/assign",
            json={"assigneeId": None},
        ).status_code == 404


def test_severity_override_preserves_machine_value(client, db):
    project = _setup(client)
    finding = _seed_finding(db, project["id"], severity="high")

    resp = client.put(
        f"/api/v1/findings/{finding.id}/severity-override",
        json={"severity": "critical",
              "justification": "data includes payment records"},
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["severity"] == "high"          # machine value untouched
    assert body["severityOverride"] == "critical"
    assert body["severityOriginal"] == "high"
    assert "payment records" in body["severityOverrideJustification"]

    # History records the override with justification.
    history = client.get(f"/api/v1/findings/{finding.id}/history").json()
    severity_events = [h for h in history if h["eventType"] == "severity"]
    assert severity_events
    assert severity_events[0]["detail"]["newSeverity"] == "critical"
    assert severity_events[0]["detail"]["machineSeverity"] == "high"


def test_severity_override_requires_justification(client, db):
    project = _setup(client)
    finding = _seed_finding(db, project["id"])
    resp = client.put(
        f"/api/v1/findings/{finding.id}/severity-override",
        json={"severity": "low", "justification": "short"},
    )
    assert resp.status_code == 422  # justification min length


def test_severity_override_unrated_clears_override(client, db):
    project = _setup(client)
    finding = _seed_finding(db, project["id"], severity="high")
    client.put(f"/api/v1/findings/{finding.id}/severity-override",
               json={"severity": "critical",
                     "justification": "legit business context here"})
    resp = client.put(f"/api/v1/findings/{finding.id}/severity-override",
                      json={"severity": "unrated",
                            "justification": "evidence was insufficient"})
    assert resp.status_code == 200
    assert resp.json()["severityOverride"] is None
    assert resp.json()["severity"] == "high"  # machine value still intact


def test_business_impact_roundtrip(client, db):
    project = _setup(client)
    finding = _seed_finding(db, project["id"])
    resp = client.put(
        f"/api/v1/findings/{finding.id}/business-impact",
        json={"businessImpact": "Customer PII readable cross-tenant."},
    )
    assert resp.status_code == 200
    assert resp.json()["businessImpact"] == \
        "Customer PII readable cross-tenant."

    # Default when never recorded: empty → reports mark it unavailable.
    other = _seed_finding(db, project["id"], path="/api/accounts/9")
    detail = client.get(f"/api/v1/findings/{other.id}").json()
    assert detail["businessImpact"] == ""


# ── Findings pagination ─────────────────────────────────────────────────


def test_findings_pagination(client, db):
    project = _setup(client)
    for i in range(5):
        _seed_finding(db, project["id"], path=f"/api/items/{i}")
    page1 = client.get("/api/v1/findings?page=1&pageSize=2").json()
    assert page1["total"] == 5
    assert len(page1["items"]) == 2
    page3 = client.get("/api/v1/findings?page=3&pageSize=2").json()
    assert len(page3["items"]) == 1


# ── Correlation ─────────────────────────────────────────────────────────


def test_correlation_suggests_same_endpoint_same_category(client, db):
    project = _setup(client)
    _seed_finding(db, project["id"], path="/api/orders/7",
                  resource_identifier="ord_…0007")
    _seed_finding(db, project["id"], path="/api/orders/7",
                  resource_identifier="ord_…0007")
    resp = client.get(
        f"/api/v1/findings/correlations?project_id={project['id']}"
    )
    assert resp.status_code == 200
    candidates = resp.json()
    assert len(candidates) == 1
    assert candidates[0]["matchScore"] >= 0.5
    compared = candidates[0]["comparedAttributes"]
    assert compared["category"]["matched"] is True
    assert compared["endpointMethod"]["matched"] is True


def test_correlation_ignores_different_endpoints(client, db):
    project = _setup(client)
    _seed_finding(db, project["id"], path="/api/orders/7",
                  resource_identifier="ord_…0007")
    _seed_finding(db, project["id"], path="/api/invoices/3",
                  resource_identifier="inv_…0003")
    resp = client.get(
        f"/api/v1/findings/correlations?project_id={project['id']}"
    )
    assert resp.status_code == 200
    assert resp.json() == []


def test_correlation_merge_keeps_both_findings_and_evidence(client, db):
    project = _setup(client)
    ev_a = {"comparison": {"probe_status": 200, "run": "a"}}
    ev_b = {"comparison": {"probe_status": 201, "run": "b"}}
    a = _seed_finding(db, project["id"], path="/api/orders/7",
                      evidence=ev_a)
    b = _seed_finding(db, project["id"], path="/api/orders/7",
                      evidence=ev_b)
    candidates = client.get(
        f"/api/v1/findings/correlations?project_id={project['id']}"
    ).json()
    assert len(candidates) == 1

    decision = client.post(
        f"/api/v1/findings/correlations/decision?project_id={project['id']}",
        json={"canonicalId": str(a.id), "duplicateId": str(b.id),
              "decision": "merge", "note": "same underlying issue"},
    )
    assert decision.status_code == 200
    assert decision.json()["state"] == "merged"

    db.expire_all()
    from app.models.finding import Finding

    rows = db.query(Finding).filter(
        Finding.project_id == uuid.UUID(project["id"])
    ).all()
    assert len(rows) == 2                      # nothing deleted
    duplicate = next(r for r in rows if r.id == b.id)
    assert duplicate.duplicate_of == a.id
    assert duplicate.evidence == ev_b          # evidence preserved
    canonical = next(r for r in rows if r.id == a.id)
    assert canonical.evidence == ev_a

    # Merged pair is no longer suggested.
    again = client.get(
        f"/api/v1/findings/correlations?project_id={project['id']}"
    ).json()
    assert again == []

    # And the decision is in the duplicate's history.
    history = client.get(f"/api/v1/findings/{b.id}/history").json()
    corr = [h for h in history if h["eventType"] == "correlation"]
    assert corr and corr[0]["detail"]["decision"] == "merge"


def test_correlation_reject_leaves_findings_separate(client, db):
    project = _setup(client)
    a = _seed_finding(db, project["id"], path="/api/orders/7")
    b = _seed_finding(db, project["id"], path="/api/orders/7")
    decision = client.post(
        f"/api/v1/findings/correlations/decision?project_id={project['id']}",
        json={"canonicalId": str(a.id), "duplicateId": str(b.id),
              "decision": "reject", "note": "different tenants"},
    )
    assert decision.status_code == 200
    assert decision.json()["state"] == "rejected"
    db.expire_all()
    from app.models.finding import Finding

    dup = db.get(Finding, b.id)
    assert dup.duplicate_of is None
    # Rejected pair is not suggested again.
    assert client.get(
        f"/api/v1/findings/correlations?project_id={project['id']}"
    ).json() == []


def test_correlation_self_merge_is_rejected(client, db):
    project = _setup(client)
    a = _seed_finding(db, project["id"])
    resp = client.post(
        f"/api/v1/findings/correlations/decision?project_id={project['id']}",
        json={"canonicalId": str(a.id), "duplicateId": str(a.id),
              "decision": "merge"},
    )
    assert resp.status_code == 400


def test_correlation_foreign_project_is_404(client, db):
    project = _setup(client)
    _seed_finding(db, project["id"], path="/api/orders/7")
    _seed_finding(db, project["id"], path="/api/orders/7")
    with _second_user() as second:
        resp = second.get(
            f"/api/v1/findings/correlations?project_id={project['id']}"
        )
        assert resp.status_code == 404


# ── Retest ──────────────────────────────────────────────────────────────


def test_retest_creates_scoped_run_and_record(client, db, monkeypatch):
    from tests.test_bac_api import _identity, _role_by_name, _set_credential
    from tests.test_bac_api import _stub_public_dns

    # create_run revalidates scope (DNS included) — stub it like the
    # Phase 4 run tests do; no real network I/O.
    _stub_public_dns(monkeypatch)

    project = _setup(client)
    _seed_target(db, project["id"])
    endpoint = _seed_endpoint(db, project["id"], path="/api/users/{id}")
    # A credentialled identity must exist (same rule as normal runs).
    role = _role_by_name(client, "Standard Member")
    ident = _identity(client, project["id"], "carol", role["id"])
    _set_credential(client, ident["id"], "tok-retest-value")

    run = _seed_run(db, project["id"])
    finding = _seed_finding(db, project["id"], run_id=run.id,
                            endpoint_id=endpoint.id)

    resp = client.post(f"/api/v1/findings/{finding.id}/retest")
    assert resp.status_code == 200, resp.text
    record = resp.json()
    assert record["findingId"] == str(finding.id)
    assert record["runId"]
    assert record["originalStatus"] == "open"
    assert record["outcome"] is None

    # The linked run is a real Phase 4 run scoped to the finding's endpoint.
    from app.models.test_run import TestRun

    linked = db.get(TestRun, uuid.UUID(record["runId"]))
    assert linked is not None
    assert linked.status == "pending"
    assert linked.config_snapshot["endpoint_ids"] == [str(endpoint.id)]

    # History event written.
    history = client.get(f"/api/v1/findings/{finding.id}/history").json()
    retests = [h for h in history if h["eventType"] == "retest"]
    assert retests and retests[0]["detail"]["action"] == "requested"


def test_retest_requires_linked_endpoint(client, db):
    project = _setup(client)
    finding = _seed_finding(db, project["id"], endpoint_id=None)
    resp = client.post(f"/api/v1/findings/{finding.id}/retest")
    assert resp.status_code == 400


def test_retest_of_merged_finding_is_refused(client, db):
    project = _setup(client)
    endpoint = _seed_endpoint(db, project["id"])
    a = _seed_finding(db, project["id"], endpoint_id=endpoint.id)
    b = _seed_finding(db, project["id"], endpoint_id=endpoint.id)
    client.post(
        f"/api/v1/findings/correlations/decision?project_id={project['id']}",
        json={"canonicalId": str(a.id), "duplicateId": str(b.id),
              "decision": "merge"},
    )
    resp = client.post(f"/api/v1/findings/{b.id}/retest")
    assert resp.status_code == 400


def test_retest_is_owner_scoped(client, db):
    project = _setup(client)
    endpoint = _seed_endpoint(db, project["id"])
    finding = _seed_finding(db, project["id"], endpoint_id=endpoint.id)
    with _second_user() as second:
        assert second.post(
            f"/api/v1/findings/{finding.id}/retest"
        ).status_code == 404
        assert second.get(
            f"/api/v1/findings/{finding.id}/retests"
        ).status_code == 404


def _finalize_retest(db, finding, retest_status_run, **record_extra):
    """Helper: create a pending RetestRecord and finalize it."""
    from app.models.finding_workflow import RetestRecord
    from app.reporting.services import retest as retest_service

    record = RetestRecord(
        finding_id=finding.id,
        run_id=retest_status_run.id,
        status=retest_status_run.status,
        outcome=None,
        original_status=record_extra.get("original_status",
                                         finding.status),
        created_by=_user_id(db),
    )
    db.add(record)
    db.commit()
    retest_service.finalize_for_run(db, retest_status_run)
    db.commit()
    db.refresh(record)
    return record


def test_retest_outcome_fixed_requires_clean_run(client, db):
    project = _setup(client)
    endpoint = _seed_endpoint(db, project["id"])
    finding = _seed_finding(db, project["id"], endpoint_id=endpoint.id)
    retest_run = _seed_run(db, project["id"], name="Retest")
    # Endpoint cases ran; paired owner control allowed as expected.
    _seed_case(db, retest_run, endpoint, control=True, expected="allow",
               outcome="allowed")
    _seed_case(db, retest_run, endpoint, control=False, expected="deny",
               outcome="denied")

    record = _finalize_retest(db, finding, retest_run)
    assert record.outcome == "fixed"
    assert record.comparison["endpointCasesCovered"] is True
    assert record.comparison["controlsFailed"] == 0
    assert record.finalized_at is not None


def test_retest_outcome_still_present_when_violation_reobserved(client, db):
    project = _setup(client)
    endpoint = _seed_endpoint(db, project["id"])
    finding = _seed_finding(
        db, project["id"], endpoint_id=endpoint.id,
        evidence={"last_run_id": "will-be-overwritten",
                  "comparison": {"probe_status": 200}},
    )
    retest_run = _seed_run(db, project["id"], name="Retest")
    _seed_case(db, retest_run, endpoint, outcome="allowed")
    # Simulate upsert re-observing the finding in this run.
    finding.evidence = {**finding.evidence, "last_run_id": str(retest_run.id)}
    db.commit()

    record = _finalize_retest(db, finding, retest_run)
    assert record.outcome == "still_present"
    assert record.comparison["observationBasis"] == \
        "original_finding_reobserved"


def test_retest_outcome_regressed_when_resolved_finding_returns(client, db):
    project = _setup(client)
    endpoint = _seed_endpoint(db, project["id"])
    finding = _seed_finding(db, project["id"], endpoint_id=endpoint.id,
                            status="resolved")
    retest_run = _seed_run(db, project["id"], name="Retest")
    _seed_case(db, retest_run, endpoint, outcome="allowed")
    # A NEW finding row for the same violation (dedup excludes resolved).
    _seed_finding(db, project["id"], run_id=retest_run.id,
                  endpoint_id=endpoint.id)

    record = _finalize_retest(db, finding, retest_run,
                              original_status="resolved")
    assert record.outcome == "regressed"


def test_retest_outcome_inconclusive_on_failed_run(client, db):
    project = _setup(client)
    endpoint = _seed_endpoint(db, project["id"])
    finding = _seed_finding(db, project["id"], endpoint_id=endpoint.id)
    failed_run = _seed_run(db, project["id"], name="Retest", status="failed")

    record = _finalize_retest(db, finding, failed_run)
    assert record.outcome == "inconclusive"


def test_retest_outcome_inconclusive_when_control_failed(client, db):
    project = _setup(client)
    endpoint = _seed_endpoint(db, project["id"])
    finding = _seed_finding(db, project["id"], endpoint_id=endpoint.id)
    retest_run = _seed_run(db, project["id"], name="Retest",
                           status="completed_with_errors")
    # Positive control did NOT pass → never "fixed".
    _seed_case(db, retest_run, endpoint, control=True, expected="allow",
               outcome="inconclusive")

    record = _finalize_retest(db, finding, retest_run)
    assert record.outcome == "inconclusive"


def test_retest_outcome_inconclusive_without_endpoint_cases(client, db):
    project = _setup(client)
    endpoint = _seed_endpoint(db, project["id"])
    finding = _seed_finding(db, project["id"], endpoint_id=endpoint.id)
    retest_run = _seed_run(db, project["id"], name="Retest")
    # Cases exist, but for a different endpoint.
    other = _seed_endpoint(db, project["id"], path="/api/other")
    _seed_case(db, retest_run, other, outcome="denied")

    record = _finalize_retest(db, finding, retest_run)
    assert record.outcome == "inconclusive"


def test_retest_listing_reflects_finalized_outcome(client, db):
    project = _setup(client)
    endpoint = _seed_endpoint(db, project["id"])
    finding = _seed_finding(db, project["id"], endpoint_id=endpoint.id)
    retest_run = _seed_run(db, project["id"], name="Retest")
    _seed_case(db, retest_run, endpoint, control=True, expected="allow",
               outcome="allowed")
    _seed_case(db, retest_run, endpoint, outcome="denied")
    _finalize_retest(db, finding, retest_run)

    listing = client.get(
        f"/api/v1/findings/{finding.id}/retests"
    ).json()
    assert len(listing) == 1
    assert listing[0]["outcome"] == "fixed"
    assert listing[0]["comparison"]["reason"]


# ── Analytics ───────────────────────────────────────────────────────────


def test_analytics_honest_empty_state(client, db):
    project = _setup(client)
    body = client.get(
        f"/api/v1/projects/{project['id']}/analytics/summary"
    ).json()
    assert body["hasAssessments"] is False
    assert body["totalFindings"] == 0
    assert body["retest"]["successRate"] is None  # never a fake 0%
    assert body["retest"]["total"] == 0
    assert body["recentRuns"] == []
    assert body["lastAssessmentAt"] is None


def test_analytics_summary_matches_persisted_rows(client, db):
    project = _setup(client)
    run = _seed_run(db, project["id"])
    _seed_finding(db, project["id"], run_id=run.id, severity="high")
    _seed_finding(db, project["id"], run_id=run.id, severity="critical",
                  finding_type="modification", path="/api/items/1")
    _seed_finding(db, project["id"], run_id=run.id, severity=None,
                  confidence="potential", finding_type="function_level",
                  path="/api/items/2")

    body = client.get(
        f"/api/v1/projects/{project['id']}/analytics/summary"
    ).json()
    assert body["hasAssessments"] is True
    assert body["totalFindings"] == 3
    assert body["bySeverity"]["high"] == 1
    assert body["bySeverity"]["critical"] == 1
    assert body["bySeverity"]["unrated"] == 1
    assert body["openCount"] == 3
    assert body["lastAssessmentAt"] is not None
    assert len(body["recentRuns"]) == 1


def test_analytics_uses_effective_severity_after_override(client, db):
    project = _setup(client)
    run = _seed_run(db, project["id"])
    finding = _seed_finding(db, project["id"], run_id=run.id, severity="high")
    client.put(f"/api/v1/findings/{finding.id}/severity-override",
               json={"severity": "low",
                     "justification": "internal tool, low exposure"})

    body = client.get(
        f"/api/v1/projects/{project['id']}/analytics/summary"
    ).json()
    assert body["bySeverity"]["low"] == 1
    assert "high" not in body["bySeverity"]


def test_analytics_trends_from_detection_times(client, db):
    project = _setup(client)
    run = _seed_run(db, project["id"])
    past = datetime.now(timezone.utc) - timedelta(days=2)
    _seed_finding(db, project["id"], run_id=run.id,
                  first_detected_at=past)
    _seed_finding(db, project["id"], run_id=run.id)

    body = client.get(
        f"/api/v1/projects/{project['id']}/analytics/trends"
    ).json()
    days = {p["day"]: p["newFindings"] for p in body["daily"]}
    assert days[past.strftime("%Y-%m-%d")] == 1
    assert len(body["perRun"]) == 1
    assert body["perRun"][0]["runName"] == "Run 1"


def test_comparison_classifies_findings(client, db):
    project = _setup(client)
    run_a = _seed_run(db, project["id"], name="Baseline",
                      config={"endpoint_ids": ["e1"], "identity_ids": [],
                              "policy_ids": [], "modification_testing": False})
    run_b = _seed_run(db, project["id"], name="Follow-up",
                      config={"endpoint_ids": ["e2"], "identity_ids": [],
                              "policy_ids": [], "modification_testing": False})
    now = datetime.now(timezone.utc)

    # Present in A only → resolved.
    _seed_finding(db, project["id"], run_id=run_a.id, path="/api/a")
    # Present in B only, first detected inside the window → new.
    _seed_finding(db, project["id"], run_id=run_b.id, path="/api/b")
    # Present in A and re-observed in B → persistent.
    persistent = _seed_finding(db, project["id"], run_id=run_a.id,
                               path="/api/c")
    persistent.evidence = {**(persistent.evidence or {}),
                           "last_run_id": str(run_b.id)}
    db.commit()
    # Predates A, absent in A, present in B → reappearing.
    old = now - timedelta(days=30)
    _seed_finding(db, project["id"], path="/api/d",
                  first_detected_at=old,
                  evidence={"last_run_id": str(run_b.id)})

    resp = client.get(
        f"/api/v1/projects/{project['id']}/analytics/comparison"
        f"?runA={run_a.id}&runB={run_b.id}"
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["runA"]["name"] == "Baseline"
    assert body["runB"]["name"] == "Follow-up"
    assert [f["path"] for f in body["newFindings"]] == ["/api/b"]
    assert [f["path"] for f in body["resolvedFindings"]] == ["/api/a"]
    assert [f["path"] for f in body["persistentFindings"]] == ["/api/c"]
    assert [f["path"] for f in body["reappearingFindings"]] == ["/api/d"]
    assert body["configDifferences"]          # endpoint selections differ
    assert body["configDiffers"] is True
    assert body["limitations"]                # honest caveats present


def test_comparison_same_run_rejected(client, db):
    project = _setup(client)
    run = _seed_run(db, project["id"])
    resp = client.get(
        f"/api/v1/projects/{project['id']}/analytics/comparison"
        f"?runA={run.id}&runB={run.id}"
    )
    assert resp.status_code == 400


def test_comparison_foreign_project_is_404(client, db):
    project = _setup(client)
    run_a = _seed_run(db, project["id"], name="A")
    run_b = _seed_run(db, project["id"], name="B")
    with _second_user() as second:
        resp = second.get(
            f"/api/v1/projects/{project['id']}/analytics/comparison"
            f"?runA={run_a.id}&runB={run_b.id}"
        )
        assert resp.status_code == 404


def test_comparison_rejects_unfinished_runs(client, db):
    project = _setup(client)
    run_a = _seed_run(db, project["id"], name="A")
    run_b = _seed_run(db, project["id"], name="B", status="running")
    resp = client.get(
        f"/api/v1/projects/{project['id']}/analytics/comparison"
        f"?runA={run_a.id}&runB={run_b.id}"
    )
    assert resp.status_code == 400


def test_analytics_endpoints_are_owner_scoped(client, db):
    project = _setup(client)
    with _second_user() as second:
        assert second.get(
            f"/api/v1/projects/{project['id']}/analytics/summary"
        ).status_code == 404
        assert second.get(
            f"/api/v1/projects/{project['id']}/analytics/trends"
        ).status_code == 404
