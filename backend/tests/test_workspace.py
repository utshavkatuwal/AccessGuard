"""Targets, identities, and roles: CRUD rules and conflicts."""

from __future__ import annotations

from tests.conftest import BrowserClient, create_project, login, register


def _setup(client: BrowserClient) -> dict:
    register(client)
    login(client)
    return create_project(client)


def test_target_upsert_single_per_project(client: BrowserClient):
    project = _setup(client)
    first = client.put(
        f"/api/v1/projects/{project['id']}/target",
        json={"targetName": "Web", "baseUrl": "https://demo.invalid",
              "targetScope": "Strict Host"},
    )
    assert first.status_code == 200
    second = client.put(
        f"/api/v1/projects/{project['id']}/target",
        json={"targetName": "Web v2", "baseUrl": "https://demo.invalid",
              "targetScope": "Path Prefix", "allowedPaths": "/app"},
    )
    assert second.status_code == 200
    # Still exactly one target — the second call updated the first.
    listing = client.get(f"/api/v1/projects/{project['id']}/targets").json()
    assert listing["total"] == 1
    assert listing["items"][0]["targetName"] == "Web v2"
    assert listing["items"][0]["targetScope"] == "Path Prefix"


def test_target_validation(client: BrowserClient):
    project = _setup(client)
    bad = client.post(
        f"/api/v1/projects/{project['id']}/targets",
        json={"targetName": "X", "baseUrl": "javascript:alert(1)"},
    )
    assert bad.status_code == 422


def test_identity_lifecycle(client: BrowserClient):
    project = _setup(client)
    role = client.get("/api/v1/roles").json()["items"][0]
    created = client.post(
        f"/api/v1/projects/{project['id']}/test-identities",
        json={"name": "Member One", "email": "Member@Demo.INVALID",
              "roleId": role["id"], "subjectIdentifier": "usr_1041",
              "authHeaderType": "Session Cookie", "notes": "baseline"},
    )
    assert created.status_code == 201
    identity = created.json()
    assert identity["email"] == "member@demo.invalid"  # normalized

    updated = client.patch(
        f"/api/v1/test-identities/{identity['id']}",
        json={"notes": "updated", "roleId": role["id"]},
    )
    assert updated.status_code == 200
    assert updated.json()["notes"] == "updated"

    listed = client.get("/api/v1/test-identities").json()
    assert listed["total"] == 1

    assert client.delete(
        f"/api/v1/test-identities/{identity['id']}"
    ).status_code == 204
    assert client.get("/api/v1/test-identities").json()["total"] == 0


def test_identity_rejects_invalid_auth_header_type(client: BrowserClient):
    project = _setup(client)
    role = client.get("/api/v1/roles").json()["items"][0]
    bad = client.post(
        f"/api/v1/projects/{project['id']}/test-identities",
        json={"name": "X Y", "email": "x@demo.invalid", "roleId": role["id"],
              "subjectIdentifier": "usr_1", "authHeaderType": "Basic Password"},
    )
    assert bad.status_code == 422


def test_role_duplicate_name_conflict(client: BrowserClient):
    project = _setup(client)
    duplicate = client.post(
        f"/api/v1/projects/{project['id']}/roles",
        json={"name": "Standard Member", "privilegeLevel": "Standard"},
    )
    assert duplicate.status_code == 409
    assert duplicate.json()["error"]["code"] == "role_name_taken"


def test_role_delete_blocked_while_in_use(client: BrowserClient):
    project = _setup(client)
    role = client.get("/api/v1/roles").json()["items"][0]
    client.post(
        f"/api/v1/projects/{project['id']}/test-identities",
        json={"name": "Member One", "email": "m@demo.invalid",
              "roleId": role["id"], "subjectIdentifier": "usr_1"},
    )

    blocked = client.delete(f"/api/v1/roles/{role['id']}")
    assert blocked.status_code == 409
    assert blocked.json()["error"]["code"] == "role_in_use"

    # After removing the identity the role can be deleted.
    identity = client.get("/api/v1/test-identities").json()["items"][0]
    client.delete(f"/api/v1/test-identities/{identity['id']}")
    assert client.delete(
        f"/api/v1/roles/{role['id']}"
    ).status_code == 204


def test_project_delete_cascades_children(client: BrowserClient):
    project = _setup(client)
    role = client.get("/api/v1/roles").json()["items"][0]
    client.post(
        f"/api/v1/projects/{project['id']}/test-identities",
        json={"name": "Member One", "email": "m@demo.invalid",
              "roleId": role["id"], "subjectIdentifier": "usr_1"},
    )
    client.put(
        f"/api/v1/projects/{project['id']}/target",
        json={"targetName": "Web", "baseUrl": "https://demo.invalid"},
    )

    assert client.delete(
        f"/api/v1/projects/{project['id']}"
    ).status_code == 204
    assert client.get("/api/v1/test-identities").json()["total"] == 0
    assert client.get("/api/v1/roles").json()["total"] == 0
