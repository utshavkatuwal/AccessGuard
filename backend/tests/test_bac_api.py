"""Phase 4 API tests: credentials, ownership, policies, runs, findings.

Covers the API surface: write-only credential storage (encrypted at
rest), explicit ownership and policy CRUD, run validation + enqueue +
cancel, finding status changes with audit, and platform-side ownership
isolation (a second user sees nothing).
"""

from __future__ import annotations

import socket
import uuid

from sqlalchemy import text

from tests.conftest import BrowserClient, create_project, login, register

# ── Helpers ──────────────────────────────────────────────────────────────


def _stub_public_dns(monkeypatch):
    """Hostnames resolve to a public address; IP literals resolve to
    themselves (mimicking real getaddrinfo). No real network I/O."""

    def fake_getaddrinfo(host, port, **kwargs):
        address = host
        try:
            socket.inet_aton(host)
        except OSError:
            try:
                import ipaddress
                address = str(ipaddress.ip_address(host))
            except ValueError:
                address = "93.184.216.34"
        return [(socket.AF_INET, socket.SOCK_STREAM, 6, "",
                 (address, port or 443))]

    monkeypatch.setattr(socket, "getaddrinfo", fake_getaddrinfo)


def _setup(client: BrowserClient) -> dict:
    register(client)
    login(client)
    return create_project(client)


def _role_by_name(client: BrowserClient, name: str,
                  project_id: str | None = None) -> dict:
    roles = client.get("/api/v1/roles").json()["items"]
    if project_id is not None:
        roles = [r for r in roles if r["projectId"] == project_id]
    return next(r for r in roles if r["name"] == name)


def _identity(client: BrowserClient, project_id: str, name: str,
              role_id: str) -> dict:
    response = client.post(
        f"/api/v1/projects/{project_id}/test-identities",
        json={"name": name, "email": f"{name}@demo.invalid",
              "roleId": role_id, "subjectIdentifier": f"usr_{name}",
              "authHeaderType": "Bearer JWT"},
    )
    assert response.status_code == 201, response.text
    return response.json()


def _set_credential(client: BrowserClient, identity_id: str,
                    token: str = "tok-secret-value") -> dict:
    response = client.put(
        f"/api/v1/test-identities/{identity_id}/credential",
        json={"authType": "bearer", "token": token},
    )
    assert response.status_code == 200, response.text
    return response.json()


def _seed_endpoint(db, project_id: str, method: str, path: str,
                   security: dict | None = None) -> str:
    from app.models.endpoint import Endpoint

    endpoint = Endpoint(
        project_id=uuid.UUID(project_id), method=method, path=path,
        security=security or {}, discovery_source="manual",
    )
    db.add(endpoint)
    db.commit()
    return str(endpoint.id)


def _make_target(client: BrowserClient, project_id: str, url: str,
                 **extra) -> dict:
    payload = {"targetName": "Web", "baseUrl": url,
               "targetScope": "Strict Host", **extra}
    response = client.put(
        f"/api/v1/projects/{project_id}/target", json=payload,
    )
    assert response.status_code == 200, response.text
    return response.json()


def _second_user():
    """Context manager: register + login a second platform user on a
    separate cookie jar (own rate-limit/CSRF state)."""
    from contextlib import contextmanager

    from app.main import app

    @contextmanager
    def _open():
        other = BrowserClient(app, base_url="http://localhost:5173")
        register(other, username="mallory", email="mallory@example.com",
                 password="anothersecret1")
        login(other, username="mallory", password="anothersecret1")
        try:
            yield other
        finally:
            other.close()

    return _open()


# ── Credentials ──────────────────────────────────────────────────────────


def test_credential_is_write_only_and_encrypted_at_rest(
    client: BrowserClient, db
):
    project = _setup(client)
    role = _role_by_name(client, "Standard Member")
    identity = _identity(client, project["id"], "alice", role["id"])

    secret = "tok-super-secret-abc123"
    configured = _set_credential(client, identity["id"], secret)
    assert configured["configured"] is True
    assert configured["authType"] == "bearer"
    # The API response never contains the value.
    assert secret not in str(configured)

    # Reads return metadata + masked hint only.
    read = client.get(
        f"/api/v1/test-identities/{identity['id']}/credential"
    ).json()
    assert read["configured"] is True
    assert secret not in str(read)

    # The database column holds ciphertext, never plaintext.
    row = db.execute(text(
        "SELECT encrypted_payload FROM test_identity_credentials "
        "WHERE identity_id = :iid"
    ), {"iid": identity["id"]}).fetchone()
    assert row is not None
    assert secret not in row[0]
    assert row[0].startswith("gAAAA")  # Fernet token

    # The identity listing never carries credential material.
    listing = client.get("/api/v1/test-identities").json()
    assert secret not in str(listing)

    # Delete → no credential configured.
    assert client.delete(
        f"/api/v1/test-identities/{identity['id']}/credential"
    ).status_code == 204
    after = client.get(
        f"/api/v1/test-identities/{identity['id']}/credential"
    ).json()
    assert after["configured"] is False
    assert client.delete(
        f"/api/v1/test-identities/{identity['id']}/credential"
    ).status_code == 404


def test_credential_refused_without_encryption_key(
    client: BrowserClient, monkeypatch
):
    project = _setup(client)
    role = _role_by_name(client, "Standard Member")
    identity = _identity(client, project["id"], "alice", role["id"])
    _set_credential(client, identity["id"])  # works while key exists

    # Simulate a server with no CREDENTIALS_ENCRYPTION_KEY: storing must
    # be refused with 503 — there is no plaintext fallback.
    from app.core.config import Settings
    from app.services import bac_service

    monkeypatch.setattr(
        bac_service, "get_settings",
        lambda: Settings(_env_file=None, credentials_encryption_key=""),
    )
    refused = client.put(
        f"/api/v1/test-identities/{identity['id']}/credential",
        json={"authType": "bearer", "token": "another-secret"},
    )
    assert refused.status_code == 503
    assert refused.json()["error"]["code"] == \
        "credential_encryption_unavailable"


def test_credential_payload_validation(client: BrowserClient):
    project = _setup(client)
    role = _role_by_name(client, "Standard Member")
    identity = _identity(client, project["id"], "alice", role["id"])

    missing_token = client.put(
        f"/api/v1/test-identities/{identity['id']}/credential",
        json={"authType": "bearer"},
    )
    assert missing_token.status_code == 400

    missing_fields = client.put(
        f"/api/v1/test-identities/{identity['id']}/credential",
        json={"authType": "cookie", "name": "sid"},
    )
    assert missing_fields.status_code == 400

    bad_type = client.put(
        f"/api/v1/test-identities/{identity['id']}/credential",
        json={"authType": "magic_link", "token": "x"},
    )
    assert bad_type.status_code == 422


def test_credential_other_users_identity_is_404(client: BrowserClient):
    project = _setup(client)
    role = _role_by_name(client, "Standard Member")
    identity = _identity(client, project["id"], "alice", role["id"])

    with _second_user() as second:
        assert second.get(
            f"/api/v1/test-identities/{identity['id']}/credential"
        ).status_code == 404
        assert second.put(
            f"/api/v1/test-identities/{identity['id']}/credential",
            json={"authType": "bearer", "token": "x"},
        ).status_code == 404


# ── Resource ownership ───────────────────────────────────────────────────


def test_ownership_lifecycle(client: BrowserClient):
    project = _setup(client)
    role = _role_by_name(client, "Standard Member")
    owner = _identity(client, project["id"], "bob", role["id"])

    created = client.post(
        f"/api/v1/projects/{project['id']}/resource-ownership",
        json={"resourceClass": "user", "resourceIdentifier": "42",
              "ownerIdentityId": owner["id"], "parameterName": "user_id",
              "allowModification": True},
    )
    assert created.status_code == 201, created.text
    record = created.json()
    assert record["allowModification"] is True

    # Duplicate resource declaration → conflict.
    duplicate = client.post(
        f"/api/v1/projects/{project['id']}/resource-ownership",
        json={"resourceClass": "user", "resourceIdentifier": "42",
              "ownerIdentityId": owner["id"]},
    )
    assert duplicate.status_code == 409

    listing = client.get(
        f"/api/v1/projects/{project['id']}/resource-ownership"
    ).json()
    assert listing["total"] == 1

    updated = client.patch(
        f"/api/v1/resource-ownership/{record['id']}",
        json={"allowModification": False},
    )
    assert updated.status_code == 200
    assert updated.json()["allowModification"] is False

    assert client.delete(
        f"/api/v1/resource-ownership/{record['id']}"
    ).status_code == 204
    assert client.get(
        f"/api/v1/projects/{project['id']}/resource-ownership"
    ).json()["total"] == 0


def test_ownership_rejects_foreign_identity(client: BrowserClient, db):
    project_a = _setup(client)
    role = _role_by_name(client, "Standard Member")
    identity = _identity(client, project_a["id"], "bob", role["id"])

    # A second project owned by the same user, with its own identity.
    project_b = create_project(client, name="Second Project")
    role_b = _role_by_name(client, "Standard Member", project_id=project_b["id"])
    other_identity = _identity(client, project_b["id"], "carol", role_b["id"])

    bad = client.post(
        f"/api/v1/projects/{project_a['id']}/resource-ownership",
        json={"resourceClass": "user", "resourceIdentifier": "1",
              "ownerIdentityId": other_identity["id"]},
    )
    assert bad.status_code == 400
    assert identity["id"]  # sanity


# ── Authorization policies ───────────────────────────────────────────────


def test_policy_lifecycle_with_rules(client: BrowserClient, db):
    project = _setup(client)
    admin_role = _role_by_name(client, "Administrator")
    endpoint_id = _seed_endpoint(db, project["id"], "GET", "/admin/stats")

    created = client.post(
        f"/api/v1/projects/{project['id']}/authorization-policies",
        json={
            "name": "Admin gate",
            "mode": "Vertical Escalation",
            "rules": [{
                "ruleKind": "function_access",
                "subjectType": "any",
                "requiredRoleId": admin_role["id"],
                "method": "GET",
                "pathPattern": "/admin/stats",
                "priority": 5,
            }],
        },
    )
    assert created.status_code == 201, created.text
    policy = created.json()
    assert len(policy["rules"]) == 1
    assert policy["rules"][0]["requiredRoleId"] == admin_role["id"]

    listing = client.get(
        f"/api/v1/projects/{project['id']}/authorization-policies"
    ).json()
    assert listing["total"] == 1

    # Adding a rule scoped to an endpoint id.
    added = client.post(
        f"/api/v1/authorization-policies/{policy['id']}/rules",
        json={"ruleKind": "object_access", "subjectType": "role",
              "subjectId": admin_role["id"], "effect": "allow",
              "endpointIds": [endpoint_id], "resourceClass": ""},
    )
    assert added.status_code == 201, added.text

    # Endpoint from another project → rejected.
    other_project = create_project(client, name="Other")
    foreign_endpoint = _seed_endpoint(db, other_project["id"], "GET", "/x")
    bad = client.post(
        f"/api/v1/authorization-policies/{policy['id']}/rules",
        json={"ruleKind": "object_access", "subjectType": "any",
              "effect": "deny", "endpointIds": [foreign_endpoint]},
    )
    assert bad.status_code == 400

    # Rule without required subject id → rejected.
    bad_subject = client.post(
        f"/api/v1/authorization-policies/{policy['id']}/rules",
        json={"ruleKind": "object_access", "subjectType": "role",
              "effect": "deny"},
    )
    assert bad_subject.status_code == 400

    # Delete rule, then policy.
    rule_id = added.json()["id"]
    assert client.delete(
        f"/api/v1/authorization-policy-rules/{rule_id}"
    ).status_code == 204
    assert client.delete(
        f"/api/v1/authorization-policies/{policy['id']}"
    ).status_code == 204
    assert client.get(
        f"/api/v1/projects/{project['id']}/authorization-policies"
    ).json()["total"] == 0


def test_policy_isolated_between_users(client: BrowserClient):
    project = _setup(client)
    created = client.post(
        f"/api/v1/projects/{project['id']}/authorization-policies",
        json={"name": "Mine"},
    ).json()

    with _second_user() as second:
        assert second.patch(
            f"/api/v1/authorization-policies/{created['id']}",
            json={"name": "Stolen"},
        ).status_code == 404
        assert second.delete(
            f"/api/v1/authorization-policies/{created['id']}"
        ).status_code == 404


# ── Test runs ────────────────────────────────────────────────────────────


def test_run_requires_configured_credential(
    client: BrowserClient, db, monkeypatch
):
    _stub_public_dns(monkeypatch)
    project = _setup(client)
    role = _role_by_name(client, "Standard Member")
    identity = _identity(client, project["id"], "alice", role["id"])
    endpoint_id = _seed_endpoint(db, project["id"], "GET", "/me")
    _make_target(client, project["id"], "https://demo.invalid")

    # Identity exists but has no credential → run refused.
    refused = client.post(
        f"/api/v1/projects/{project['id']}/test-runs",
        json={"targetId": client.get(
                  f"/api/v1/projects/{project['id']}/targets"
              ).json()["items"][0]["id"],
              "endpointIds": [endpoint_id],
              "identityIds": [identity["id"]]},
    )
    assert refused.status_code == 400
    assert "credential" in refused.json()["error"]["message"].lower()

    # With a credential the run enqueues as pending.
    _set_credential(client, identity["id"])
    accepted = client.post(
        f"/api/v1/projects/{project['id']}/test-runs",
        json={"targetId": client.get(
                  f"/api/v1/projects/{project['id']}/targets"
              ).json()["items"][0]["id"],
              "endpointIds": [endpoint_id],
              "identityIds": [identity["id"]]},
    )
    assert accepted.status_code == 201, accepted.text
    run = accepted.json()
    assert run["status"] == "pending"
    assert run["configSnapshot"]["target_id"]
    # Nothing has executed yet.
    assert run["casesTotal"] == 0


def test_run_validation_rejects_foreign_resources(
    client: BrowserClient, db, monkeypatch
):
    _stub_public_dns(monkeypatch)
    project = _setup(client)
    role = _role_by_name(client, "Standard Member")
    identity = _identity(client, project["id"], "alice", role["id"])
    _set_credential(client, identity["id"])
    endpoint_id = _seed_endpoint(db, project["id"], "GET", "/me")
    target = _make_target(client, project["id"], "https://demo.invalid")

    # Endpoint from another project.
    other = create_project(client, name="Other Project")
    foreign_endpoint = _seed_endpoint(db, other["id"], "GET", "/foreign")
    bad = client.post(
        f"/api/v1/projects/{project['id']}/test-runs",
        json={"targetId": target["id"],
              "endpointIds": [foreign_endpoint],
              "identityIds": [identity["id"]]},
    )
    assert bad.status_code == 400

    # Target from another project → 404 (never confirms existence).
    foreign_target = _make_target(client, other["id"],
                                  "https://other.invalid")
    bad_target = client.post(
        f"/api/v1/projects/{project['id']}/test-runs",
        json={"targetId": foreign_target["id"],
              "endpointIds": [endpoint_id],
              "identityIds": [identity["id"]]},
    )
    assert bad_target.status_code == 404

    # Unknown identity.
    bad_identity = client.post(
        f"/api/v1/projects/{project['id']}/test-runs",
        json={"targetId": target["id"],
              "endpointIds": [endpoint_id],
              "identityIds": [str(uuid.uuid4())]},
    )
    assert bad_identity.status_code == 400

    # Unknown policy.
    bad_policy = client.post(
        f"/api/v1/projects/{project['id']}/test-runs",
        json={"targetId": target["id"],
              "endpointIds": [endpoint_id],
              "identityIds": [identity["id"]],
              "policyIds": [str(uuid.uuid4())]},
    )
    assert bad_policy.status_code == 400


def test_run_scope_enforcement_two_layer(
    client: BrowserClient, db, monkeypatch
):
    _stub_public_dns(monkeypatch)
    from app.core.config import get_settings

    project = _setup(client)
    role = _role_by_name(client, "Standard Member")
    identity = _identity(client, project["id"], "alice", role["id"])
    _set_credential(client, identity["id"])
    endpoint_id = _seed_endpoint(db, project["id"], "GET", "/me")
    settings = get_settings()
    original_allowlist = settings.local_target_allowlist
    try:
        # Metadata address: never reachable regardless of target flags.
        metadata_target = _make_target(
            client, project["id"], "http://169.254.169.254/"
        )
        blocked = client.post(
            f"/api/v1/projects/{project['id']}/test-runs",
            json={"targetId": metadata_target["id"],
                  "endpointIds": [endpoint_id],
                  "identityIds": [identity["id"]]},
        )
        assert blocked.status_code == 400
        assert "scope" in blocked.json()["error"]["message"].lower()

        # Local target: operator allowlist present but per-target
        # approval missing → refused.
        settings.local_target_allowlist = "127.0.0.1:9001"
        local_target = _make_target(
            client, project["id"], "http://127.0.0.1:9001"
        )
        not_approved = client.post(
            f"/api/v1/projects/{project['id']}/test-runs",
            json={"targetId": local_target["id"],
                  "endpointIds": [endpoint_id],
                  "identityIds": [identity["id"]]},
        )
        assert not_approved.status_code == 400

        # Per-target approval present but operator allowlist empty →
        # still refused (both halves required).
        approved = _make_target(
            client, project["id"], "http://127.0.0.1:9001",
            localTargetApproved=True,
        )
        settings.local_target_allowlist = ""
        no_operator = client.post(
            f"/api/v1/projects/{project['id']}/test-runs",
            json={"targetId": approved["id"],
                  "endpointIds": [endpoint_id],
                  "identityIds": [identity["id"]]},
        )
        assert no_operator.status_code == 400

        # Both halves → accepted.
        settings.local_target_allowlist = "127.0.0.1:9001"
        ok = client.post(
            f"/api/v1/projects/{project['id']}/test-runs",
            json={"targetId": approved["id"],
                  "endpointIds": [endpoint_id],
                  "identityIds": [identity["id"]]},
        )
        assert ok.status_code == 201, ok.text
        # Never executed here — cancel so no worker could pick it up.
        assert client.post(
            f"/api/v1/test-runs/{ok.json()['id']}/cancel"
        ).status_code == 200
    finally:
        settings.local_target_allowlist = original_allowlist


def test_run_cancel_and_conflicts(client: BrowserClient, db, monkeypatch):
    _stub_public_dns(monkeypatch)
    project = _setup(client)
    role = _role_by_name(client, "Standard Member")
    identity = _identity(client, project["id"], "alice", role["id"])
    _set_credential(client, identity["id"])
    endpoint_id = _seed_endpoint(db, project["id"], "GET", "/me")
    target = _make_target(client, project["id"], "https://demo.invalid")

    run = client.post(
        f"/api/v1/projects/{project['id']}/test-runs",
        json={"targetId": target["id"],
              "endpointIds": [endpoint_id],
              "identityIds": [identity["id"]]},
    ).json()

    cancelled = client.post(f"/api/v1/test-runs/{run['id']}/cancel")
    assert cancelled.status_code == 200
    assert cancelled.json()["cancelRequested"] is True

    # Finished runs cannot be cancelled again.
    from app.models.test_run import TestRun
    row = db.get(TestRun, uuid.UUID(run["id"]))
    row.status = "completed"
    db.commit()
    assert client.post(
        f"/api/v1/test-runs/{run['id']}/cancel"
    ).status_code == 409

    # Listing shows the run; detail carries cases.
    listing = client.get("/api/v1/test-runs").json()
    assert listing["total"] == 1
    detail = client.get(f"/api/v1/test-runs/{run['id']}").json()
    assert detail["id"] == run["id"]
    assert isinstance(detail["cases"], list)


def test_run_isolated_between_users(client: BrowserClient, db, monkeypatch):
    _stub_public_dns(monkeypatch)
    project = _setup(client)
    role = _role_by_name(client, "Standard Member")
    identity = _identity(client, project["id"], "alice", role["id"])
    _set_credential(client, identity["id"])
    endpoint_id = _seed_endpoint(db, project["id"], "GET", "/me")
    target = _make_target(client, project["id"], "https://demo.invalid")
    run = client.post(
        f"/api/v1/projects/{project['id']}/test-runs",
        json={"targetId": target["id"],
              "endpointIds": [endpoint_id],
              "identityIds": [identity["id"]]},
    ).json()

    with _second_user() as second:
        assert second.get(
            f"/api/v1/test-runs/{run['id']}"
        ).status_code == 404
        assert second.post(
            f"/api/v1/test-runs/{run['id']}/cancel"
        ).status_code == 404
        assert second.get("/api/v1/test-runs").json()["total"] == 0


# ── Findings ─────────────────────────────────────────────────────────────


def _seed_finding(db, project_id: str) -> str:
    from app.models.finding import Finding

    finding = Finding(
        project_id=uuid.UUID(project_id),
        method="GET", path="/api/users/2",
        finding_type="bola_idor",
        title="Object-level authorization bypass: GET /api/users/2",
        description="cross-owner read confirmed",
        resource_class="user", resource_identifier="usr_…0042",
        expected_behavior="Expected: deny",
        observed_behavior="Observed successful access",
        evidence={"comparison": {"probe_status": 200}},
        confidence="confirmed", severity="high", status="open",
        remediation="Enforce object-level authorization.",
    )
    db.add(finding)
    db.commit()
    return str(finding.id)


def test_finding_status_change_is_audited(client: BrowserClient, db):
    project = _setup(client)
    finding_id = _seed_finding(db, project["id"])

    listing = client.get("/api/v1/findings").json()
    assert listing["total"] == 1
    assert listing["items"][0]["severity"] == "high"
    assert listing["items"][0]["confidence"] == "confirmed"

    updated = client.patch(
        f"/api/v1/findings/{finding_id}",
        json={"status": "false_positive", "note": "expected behavior"},
    )
    assert updated.status_code == 200
    assert updated.json()["status"] == "false_positive"

    # Status change is audited.
    audit = db.execute(text(
        "SELECT metadata FROM audit_events "
        "WHERE action = 'finding.status_change' ORDER BY id DESC LIMIT 1"
    )).fetchone()
    assert audit is not None
    assert audit[0]["to"] == "false_positive"

    # Invalid status → 422.
    bad = client.patch(
        f"/api/v1/findings/{finding_id}", json={"status": "whatever"},
    )
    assert bad.status_code == 422

    # Filter by status.
    open_only = client.get("/api/v1/findings?status=open").json()
    assert open_only["total"] == 0


def test_finding_isolated_between_users(client: BrowserClient, db):
    project = _setup(client)
    finding_id = _seed_finding(db, project["id"])

    with _second_user() as second:
        assert second.get(f"/api/v1/findings/{finding_id}").status_code == 404
        assert second.patch(
            f"/api/v1/findings/{finding_id}",
            json={"status": "resolved"},
        ).status_code == 404
        assert second.get("/api/v1/findings").json()["total"] == 0


# ── Local-target approval flag on targets ────────────────────────────────


def test_target_local_approval_roundtrip(client: BrowserClient):
    project = _setup(client)
    created = _make_target(
        client, project["id"], "http://127.0.0.1:9002",
        localTargetApproved=True,
    )
    assert created["localTargetApproved"] is True

    # An update that omits the flag must NOT revoke the approval.
    updated = client.put(
        f"/api/v1/projects/{project['id']}/target",
        json={"targetName": "Web", "baseUrl": "http://127.0.0.1:9002"},
    )
    assert updated.status_code == 200
    assert updated.json()["localTargetApproved"] is True

    # Explicit false does revoke it.
    revoked = client.put(
        f"/api/v1/projects/{project['id']}/target",
        json={"targetName": "Web", "baseUrl": "http://127.0.0.1:9002",
              "localTargetApproved": False},
    )
    assert revoked.json()["localTargetApproved"] is False
