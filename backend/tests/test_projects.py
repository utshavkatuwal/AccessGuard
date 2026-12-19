"""Project CRUD, role seeding, and validation."""

from __future__ import annotations

from tests.conftest import BrowserClient, create_project, login, register


def test_create_project_seeds_role_templates(client: BrowserClient):
    register(client)
    login(client)
    project = create_project(client)
    assert project["name"] == "Demo Bank"
    assert project["targetUrl"] == "https://demo.invalid"

    roles = client.get("/api/v1/roles").json()
    assert roles["total"] == 3
    names = {r["name"] for r in roles["items"]}
    assert names == {"Standard Member", "Read-Only Auditor", "Administrator"}
    assert all(r["projectId"] == project["id"] for r in roles["items"])


def test_list_only_returns_own_projects(client: BrowserClient):
    register(client)
    login(client)
    create_project(client, name="First")
    create_project(client, name="Second")
    listing = client.get("/api/v1/projects").json()
    assert listing["total"] == 2
    assert {p["name"] for p in listing["items"]} == {"First", "Second"}


def test_get_update_delete_project(client: BrowserClient):
    register(client)
    login(client)
    project = create_project(client)

    fetched = client.get(f"/api/v1/projects/{project['id']}")
    assert fetched.status_code == 200
    assert fetched.json()["id"] == project["id"]

    updated = client.patch(
        f"/api/v1/projects/{project['id']}",
        json={"name": "Renamed Bank", "environment": "Staging"},
    )
    assert updated.status_code == 200
    assert updated.json()["name"] == "Renamed Bank"
    assert updated.json()["environment"] == "Staging"

    deleted = client.delete(f"/api/v1/projects/{project['id']}")
    assert deleted.status_code == 204
    assert client.get(
        f"/api/v1/projects/{project['id']}"
    ).status_code == 404
    assert client.get("/api/v1/projects").json()["total"] == 0


def test_project_validation_rejects_bad_payloads(client: BrowserClient):
    register(client)
    login(client)
    bad_url = client.post(
        "/api/v1/projects",
        json={"name": "X", "targetUrl": "ftp://nope"},
    )
    assert bad_url.status_code == 422

    short_name = client.post(
        "/api/v1/projects", json={"name": "a"}
    )
    assert short_name.status_code == 422
    assert short_name.json()["error"]["code"] == "validation_error"

    bad_env = client.post(
        "/api/v1/projects",
        json={"name": "Valid", "environment": "Production"},
    )
    assert bad_env.status_code == 422


def test_unauthenticated_access_rejected(client: BrowserClient):
    assert client.get("/api/v1/projects").status_code == 401
    assert client.post(
        "/api/v1/projects", json={"name": "Nope"}
    ).status_code in (401, 403)
