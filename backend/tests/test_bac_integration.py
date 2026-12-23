"""Phase 4 integration tests — full pipeline against vulnapi.

The deliberately vulnerable fixture (vulnapi/app.py) runs as a local
subprocess on 127.0.0.1. AccessGuard reaches it only through the
two-layer local-target exception (operator allowlist + per-target
approval), exactly as a real local target would be reached.

What this proves end to end:
- real authorization defects are detected and confirmed with evidence
  (not from status codes alone),
- correctly enforced endpoints are NOT flagged,
- DELETE is never sent,
- redirects are never followed,
- credentials never appear in API responses, evidence, or the DB,
- scope enforcement blocks off-scope and non-public addresses,
- a cancelled run executes nothing,
- run history persists through refresh.
"""

from __future__ import annotations

import asyncio
import json
import pathlib
import socket
import subprocess
import sys
import time
import uuid

import httpx
import pytest
from sqlalchemy import text

from app.models.project import AuthorizedTarget
from tests.conftest import BrowserClient, create_project, login, register

REPO_ROOT = pathlib.Path(__file__).resolve().parent.parent.parent
VULNAPI_DIR = REPO_ROOT / "vulnapi"
PORT = 19337
BASE_URL = f"http://127.0.0.1:{PORT}"

TOKENS = ("tok-alice", "tok-bob", "tok-admin")


# ── vulnapi subprocess ──────────────────────────────────────────────────


@pytest.fixture(scope="module")
def vulnapi():
    process = subprocess.Popen(
        [sys.executable, "-m", "uvicorn", "app:app",
         "--host", "127.0.0.1", "--port", str(PORT)],
        cwd=VULNAPI_DIR,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    deadline = time.monotonic() + 30
    ready = False
    while time.monotonic() < deadline:
        try:
            response = httpx.get(f"{BASE_URL}/api/public/health", timeout=1)
            if response.status_code == 200:
                ready = True
                break
        except Exception:
            time.sleep(0.25)
    if not ready:
        process.terminate()
        pytest.fail("vulnapi did not become ready within 30s")
    try:
        yield BASE_URL
    finally:
        process.terminate()
        process.wait(timeout=10)


def _reset_fixture(base_url: str) -> None:
    response = httpx.post(f"{base_url}/api/_reset", timeout=5)
    assert response.status_code == 200


def _request_log(base_url: str) -> list[dict]:
    response = httpx.get(f"{base_url}/api/_request_log", timeout=5)
    assert response.status_code == 200
    return response.json()["requests"]


# ── shared setup ────────────────────────────────────────────────────────


def _role_by_name(client: BrowserClient, name: str) -> dict:
    roles = client.get("/api/v1/roles").json()["items"]
    return next(r for r in roles if r["name"] == name)


def _identity(client: BrowserClient, project_id: str, name: str,
              role_id: str) -> dict:
    response = client.post(
        f"/api/v1/projects/{project_id}/test-identities",
        json={"name": name, "email": f"{name}@demo.invalid",
              "roleId": role_id, "subjectIdentifier": name,
              "authHeaderType": "Bearer JWT"},
    )
    assert response.status_code == 201, response.text
    identity = response.json()
    set_cred = client.put(
        f"/api/v1/test-identities/{identity['id']}/credential",
        json={"authType": "bearer", "token": f"tok-{name}"},
    )
    assert set_cred.status_code == 200, set_cred.text
    return identity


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
    response = client.put(
        f"/api/v1/projects/{project_id}/target",
        json={"targetName": "Vulnerable fixture", "baseUrl": url,
              "targetScope": "Strict Host", **extra},
    )
    assert response.status_code == 200, response.text
    return response.json()


def _full_setup(client: BrowserClient, db) -> dict:
    """Project with three identities, endpoints, ownership, policy."""
    register(client)
    login(client)
    project = create_project(client)

    member_role = _role_by_name(client, "Standard Member")
    admin_role = _role_by_name(client, "Administrator")
    alice = _identity(client, project["id"], "alice", member_role["id"])
    bob = _identity(client, project["id"], "bob", member_role["id"])
    admin = _identity(client, project["id"], "admin", admin_role["id"])

    endpoint_ids = [
        _seed_endpoint(db, project["id"], "GET", "/api/users/{user_id}",
                       security={"required": ["bearerAuth"]}),
        _seed_endpoint(db, project["id"], "PUT", "/api/users/{user_id}"),
        _seed_endpoint(db, project["id"], "GET", "/api/orders/{order_id}"),
        _seed_endpoint(db, project["id"], "GET", "/api/admin/stats"),
        _seed_endpoint(db, project["id"], "POST", "/api/echo",
                       security={"required": ["bearerAuth"]}),
        # Must NEVER be executed by the engine.
        _seed_endpoint(db, project["id"], "DELETE", "/api/orders/{order_id}"),
    ]

    # Ownership: bob owns user 2 and order 100 in the fixture app.
    for resource_class, identifier in (("user", "2"), ("order", "100")):
        created = client.post(
            f"/api/v1/projects/{project['id']}/resource-ownership",
            json={"resourceClass": resource_class,
                  "resourceIdentifier": identifier,
                  "ownerIdentityId": bob["id"],
                  "parameterName": ("user_id" if resource_class == "user"
                                    else "order_id"),
                  "allowModification": resource_class == "user"},
        )
        assert created.status_code == 201, created.text

    policy = client.post(
        f"/api/v1/projects/{project['id']}/authorization-policies",
        json={
            "name": "Fixture authorization model",
            "mode": "Vertical Escalation",
            "rules": [
                {
                    "ruleKind": "function_access",
                    "subjectType": "any",
                    "requiredRoleId": admin_role["id"],
                    "method": "GET",
                    "pathPattern": "/api/admin/stats",
                    "priority": 5,
                },
                # The fixture lets administrators read/modify any object;
                # without this rule the engine would (wrongly) expect deny.
                {
                    "ruleKind": "object_access",
                    "subjectType": "role",
                    "subjectId": admin_role["id"],
                    "effect": "allow",
                    "resourceClass": "",
                    "priority": 10,
                },
            ],
        },
    )
    assert policy.status_code == 201, policy.text

    target = _make_target(client, project["id"], f"{BASE_URL}/",
                          localTargetApproved=True)
    return {"project": project, "alice": alice, "bob": bob, "admin": admin,
            "endpoint_ids": endpoint_ids, "target": target,
            "policy": policy.json()}


def _create_run(client: BrowserClient, setup: dict,
                **extra) -> dict:
    response = client.post(
        f"/api/v1/projects/{setup['project']['id']}/test-runs",
        json={"targetId": setup["target"]["id"],
              "endpointIds": setup["endpoint_ids"],
              "identityIds": [setup["alice"]["id"], setup["bob"]["id"],
                              setup["admin"]["id"]],
              **extra},
    )
    assert response.status_code == 201, response.text
    return response.json()


@pytest.fixture()
def local_allowlist():
    """Operator half of the two-layer local-target exception."""
    from app.core.config import get_settings

    settings = get_settings()
    original = settings.local_target_allowlist
    settings.local_target_allowlist = f"127.0.0.1:{PORT}"
    try:
        yield settings
    finally:
        settings.local_target_allowlist = original


def _run_to_completion(run_id: str, expect_claimed: bool = True) -> None:
    """Claim + process exactly the way the worker process does."""
    from app.bac.worker import claim_run, process_run
    from app.core.database import SessionLocal

    db = SessionLocal()
    try:
        claimed = claim_run(db)
        if expect_claimed:
            assert claimed is not None and str(claimed.id) == run_id
        else:
            assert claimed is None
    finally:
        db.close()
    asyncio.run(process_run(uuid.UUID(run_id)))


# ── The main end-to-end scenario ────────────────────────────────────────


def test_full_run_detects_violations_and_respects_enforcement(
    client: BrowserClient, db, vulnapi, local_allowlist
):
    _reset_fixture(vulnapi)
    setup = _full_setup(client, db)
    run = _create_run(client, setup, modificationTesting=True)

    _run_to_completion(run["id"])

    detail = client.get(f"/api/v1/test-runs/{run['id']}").json()
    assert detail["status"] in ("completed", "completed_with_errors"), \
        detail.get("error")
    assert detail["casesCompleted"] == detail["casesTotal"] > 0

    # Refresh must not lose history or re-run anything.
    before = detail["casesCompleted"]
    refreshed = client.get(f"/api/v1/test-runs").json()
    assert refreshed["total"] == 1
    assert client.get(f"/api/v1/test-runs/{run['id']}").json()[
        "casesCompleted"] == before

    # No DELETE case was ever generated, and none was sent.
    assert all(c["method"] != "DELETE" for c in detail["cases"])
    log = _request_log(vulnapi)
    assert all(entry["method"] != "DELETE" for entry in log), log

    # ── Confirmed findings: real defects in the fixture ──
    findings = client.get("/api/v1/findings").json()["items"]
    bola = [f for f in findings if f["findingType"] == "bola_idor"]
    assert bola, f"expected a BOLA finding, got: {findings}"
    assert all("/api/users/" in f["path"] for f in bola)
    assert all(f["severity"] == "high" for f in bola)
    assert all(f["confidence"] == "confirmed" for f in bola)
    # Evidence beyond a status code: the response matched the owner's
    # control and referenced the resource identity.
    evidence = bola[0]["evidence"]["comparison"]
    assert evidence["probe_status"] == 200
    assert (evidence.get("resource_identity_matched")
            or evidence.get("similarity_to_control", 0) >= 0.9)

    modifications = [f for f in findings
                     if f["findingType"] == "modification"]
    assert modifications, "expected a confirmed modification finding"
    assert all(f["severity"] == "critical" for f in modifications)
    # A verified state change, not just a 2xx on the write.
    assert modifications[0]["evidence"]["comparison"].get(
        "state_changed") is True

    # ── Enforced endpoints must NOT be flagged ──
    assert all("/api/orders/" not in f["path"] for f in findings), findings
    assert all("/api/admin/stats" != f["path"].rstrip("/")
               for f in findings), findings
    assert all(f["findingType"] != "missing_authorization"
               for f in findings), findings

    # ── Denials were observed on enforced endpoints ──
    probes = [c for c in detail["cases"] if not c["control"]]
    assert any(c["path"].startswith("/api/orders/")
               and c["outcome"] == "denied" for c in probes), probes
    assert any(c["path"] == "/api/admin/stats"
               and c["outcome"] == "denied" for c in probes), probes
    assert detail["counts"]["confirmed"] >= 2

    # ── Credentials never leak ──
    serialized = json.dumps(detail) + json.dumps(
        client.get("/api/v1/findings").json())
    for token in TOKENS:
        assert token not in serialized
    rows = db.execute(text(
        "SELECT request_headers, response_excerpt FROM test_executions"
    )).fetchall()
    assert rows, "expected recorded executions"
    for row in rows:
        for token in TOKENS:
            assert token not in str(row[0])
            assert token not in str(row[1])


# ── Scope enforcement ───────────────────────────────────────────────────


def test_scope_blocks_off_scope_and_non_public_targets(
    client: BrowserClient, db, local_allowlist
):
    setup = _full_setup(client, db)

    # Connection-time check: even with a valid-looking URL, the gate
    # rejects a private address when the operator allowlist is empty.
    # (Run before the negative cases below: only one target row exists
    # per project, and those cases replace it.)
    from app.bac.execution import ScopedClient
    from app.bac.scope import ScopeGate
    from app.core.config import get_settings

    settings = get_settings()
    original = settings.local_target_allowlist
    target_row = db.get(AuthorizedTarget, uuid.UUID(setup["target"]["id"]))
    assert target_row is not None
    settings.local_target_allowlist = ""
    try:
        gate = ScopeGate(settings, target_row)
        scoped = ScopedClient(gate=gate, settings=settings)
        result = asyncio.run(scoped.execute("GET", f"{BASE_URL}/api/echo"))
        assert not result.ok
        assert result.error_code == "scope_blocked"
        assert result.scope_code == "non_public_address"
    finally:
        settings.local_target_allowlist = original

    # Host-level rejection happens before any DNS lookup.
    gate = ScopeGate(settings, target_row)
    scoped = ScopedClient(gate=gate, settings=settings)
    result = asyncio.run(scoped.execute("GET", "http://evil.invalid/x"))
    assert not result.ok
    assert result.error_code == "scope_blocked"
    assert result.scope_code == "host_out_of_scope"
    # A scheme the target never authorized is refused too.
    result = asyncio.run(scoped.execute("GET", "ftp://evil.invalid/x"))
    assert not result.ok
    assert result.scope_code == "scheme_not_allowed"

    # Off-host target refused at run creation (static scope).
    foreign = _make_target(client, setup["project"]["id"],
                           "https://evil.example.test/")
    refused = client.post(
        f"/api/v1/projects/{setup['project']['id']}/test-runs",
        json={"targetId": foreign["id"],
              "endpointIds": setup["endpoint_ids"],
              "identityIds": [setup["alice"]["id"]]},
    )
    assert refused.status_code == 400
    assert "scope" in refused.json()["error"]["message"].lower()

    # Metadata address refused: never reachable, whatever the flags.
    metadata = _make_target(client, setup["project"]["id"],
                            "http://169.254.169.254/")
    refused = client.post(
        f"/api/v1/projects/{setup['project']['id']}/test-runs",
        json={"targetId": metadata["id"],
              "endpointIds": setup["endpoint_ids"],
              "identityIds": [setup["alice"]["id"]]},
    )
    assert refused.status_code == 400


def test_redirects_are_recorded_never_followed(
    client: BrowserClient, db, vulnapi, local_allowlist
):
    from app.bac.execution import ScopedClient
    from app.bac.scope import ScopeGate
    from app.core.config import get_settings
    from app.models.project import AuthorizedTarget

    setup = _full_setup(client, db)
    target_row = db.get(AuthorizedTarget, uuid.UUID(setup["target"]["id"]))
    gate = ScopeGate(get_settings(), target_row)
    scoped = ScopedClient(gate=gate, settings=get_settings())

    result = asyncio.run(
        scoped.execute("GET", f"{BASE_URL}/api/redirect")
    )
    # The 3xx itself is evidence; nothing followed it.
    assert result.status == 302
    assert result.ok
    assert "evil.invalid" in result.headers.get("location", "")
    # No request ever left for the redirect destination (it is not our
    # fixture host, so the fixture's log contains only fixture paths).
    for entry in _request_log(vulnapi):
        assert entry["path"].startswith("/api/")


# ── Cancellation ────────────────────────────────────────────────────────


def test_cancelled_run_executes_nothing(
    client: BrowserClient, db, vulnapi, local_allowlist
):
    _reset_fixture(vulnapi)
    setup = _full_setup(client, db)
    run = _create_run(client, setup)

    cancel = client.post(f"/api/v1/test-runs/{run['id']}/cancel")
    assert cancel.status_code == 200
    assert cancel.json()["cancelRequested"] is True

    # The worker's claim step closes the run out without executing.
    _run_to_completion(run["id"], expect_claimed=False)

    detail = client.get(f"/api/v1/test-runs/{run['id']}").json()
    assert detail["status"] == "cancelled"
    # The fixture saw no traffic at all (beyond our own introspection).
    traffic = [e for e in _request_log(vulnapi)
               if e["path"] not in ("/api/_request_log", "/api/_reset")]
    assert traffic == []
    assert all(c["outcome"] in ("", "inconclusive", None)
               for c in detail["cases"]) or detail["cases"] == []


def test_run_never_starts_without_credentials(
    client: BrowserClient, db, local_allowlist
):
    register(client)
    login(client)
    project = create_project(client)
    role = _role_by_name(client, "Standard Member")
    member_role_id = role["id"]
    response = client.post(
        f"/api/v1/projects/{project['id']}/test-identities",
        json={"name": "alice", "email": "alice@demo.invalid",
              "roleId": member_role_id, "subjectIdentifier": "alice",
              "authHeaderType": "Bearer JWT"},
    )
    assert response.status_code == 201
    identity = response.json()
    endpoint_id = _seed_endpoint(db, project["id"], "GET", "/api/me",
                                 security={"required": ["bearerAuth"]})
    target = _make_target(client, project["id"], f"{BASE_URL}/",
                          localTargetApproved=True)

    refused = client.post(
        f"/api/v1/projects/{project['id']}/test-runs",
        json={"targetId": target["id"], "endpointIds": [endpoint_id],
              "identityIds": [identity["id"]]},
    )
    assert refused.status_code == 400
    assert "credential" in refused.json()["error"]["message"].lower()
