"""Ownership enforcement: another user's resources always return 404."""

from __future__ import annotations

from tests.conftest import BrowserClient, create_project, login, register


def _second_user_client(client: BrowserClient) -> BrowserClient:
    """Register + login bob on a separate cookie jar."""
    other = BrowserClient(client.app, base_url="http://localhost:5173")
    register(other, username="bob", email="bob@example.com")
    login(other, username="bob")
    return other


def test_cross_user_project_access_is_404(client: BrowserClient):
    register(client)
    login(client)
    project = create_project(client)

    other = _second_user_client(client)

    # Reads and writes on alice's project all look like "not found".
    assert other.get(f"/api/v1/projects/{project['id']}").status_code == 404
    assert other.patch(
        f"/api/v1/projects/{project['id']}", json={"name": "Stolen"}
    ).status_code == 404
    assert other.delete(
        f"/api/v1/projects/{project['id']}"
    ).status_code == 404

    # Alice's data is untouched.
    assert client.get(f"/api/v1/projects/{project['id']}").status_code == 200
    assert client.get("/api/v1/projects").json()["total"] == 1


def test_cross_user_target_access_is_404(client: BrowserClient):
    register(client)
    login(client)
    project = create_project(client)
    target = client.put(
        f"/api/v1/projects/{project['id']}/target",
        json={"targetName": "Web", "baseUrl": "https://demo.invalid"},
    ).json()

    other = _second_user_client(client)
    assert other.get(
        f"/api/v1/projects/{project['id']}/targets"
    ).status_code == 404  # project itself is invisible
    assert other.patch(
        f"/api/v1/targets/{target['id']}", json={"targetName": "Hacked"}
    ).status_code == 404
    assert other.delete(f"/api/v1/targets/{target['id']}").status_code == 404


def test_cross_user_identity_and_role_access_is_404(client: BrowserClient):
    register(client)
    login(client)
    project = create_project(client)
    role = client.get("/api/v1/roles").json()["items"][0]
    identity = client.post(
        f"/api/v1/projects/{project['id']}/test-identities",
        json={"name": "Member One", "email": "m@demo.invalid",
              "roleId": role["id"], "subjectIdentifier": "usr_1"},
    ).json()

    other = _second_user_client(client)
    assert other.patch(
        f"/api/v1/test-identities/{identity['id']}", json={"name": "Hacked"}
    ).status_code == 404
    assert other.delete(
        f"/api/v1/test-identities/{identity['id']}"
    ).status_code == 404
    assert other.patch(
        f"/api/v1/roles/{role['id']}", json={"name": "Hacked"}
    ).status_code == 404
    assert other.delete(f"/api/v1/roles/{role['id']}").status_code == 404
    # bob's aggregate views contain none of alice's data.
    assert other.get("/api/v1/roles").json()["total"] == 0
    assert other.get("/api/v1/test-identities").json()["total"] == 0


def test_target_requires_own_project(client: BrowserClient):
    """Creating a target under someone else's project fails."""
    register(client)
    login(client)
    project = create_project(client)

    other = _second_user_client(client)
    response = other.post(
        f"/api/v1/projects/{project['id']}/targets",
        json={"targetName": "X", "baseUrl": "https://demo.invalid"},
    )
    assert response.status_code == 404


def test_identity_requires_role_from_same_project(client: BrowserClient):
    register(client)
    login(client)
    project_a = create_project(client, name="Project A")
    project_b = create_project(client, name="Project B")
    role_a = next(
        r for r in client.get("/api/v1/roles").json()["items"]
        if r["projectId"] == project_a["id"]
    )

    # Role from project A cannot be used in project B.
    response = client.post(
        f"/api/v1/projects/{project_b['id']}/test-identities",
        json={"name": "Cross", "email": "x@demo.invalid",
              "roleId": role_a["id"], "subjectIdentifier": "usr_2"},
    )
    assert response.status_code == 400
    assert response.json()["error"]["code"] == "validation_error"
