"""Endpoint discovery API tests (Phase 3).

Covers the import workflow end to end: validation, preview, confirm,
duplicate handling, transaction rollback, pagination, filtering, detail
metadata, manual endpoints, upload limits, and project ownership.
"""

from __future__ import annotations

import io
import json
import uuid

from conftest import ALLOWED_ORIGIN, BrowserClient, create_project, login, register
from app.main import app

OAS31 = {
    "openapi": "3.1.0",
    "info": {"title": "Discovery API", "version": "3.1.0"},
    "security": [{"bearerAuth": []}],
    "components": {
        "securitySchemes": {"bearerAuth": {"type": "http", "scheme": "bearer"}},
        "schemas": {"User": {"type": "object",
                             "properties": {"id": {"type": "string"}}}},
    },
    "paths": {
        "/api/v1/users/{user_id}": {
            "get": {"operationId": "getUser", "summary": "Fetch user",
                    "tags": ["users"],
                    "parameters": [{"name": "user_id", "in": "path",
                                    "required": True,
                                    "schema": {"type": "string"}}],
                    "responses": {"200": {"description": "OK", "content": {
                        "application/json": {"schema": {
                            "$ref": "#/components/schemas/User"}}}}}},
            "delete": {"operationId": "deleteUser", "security": [],
                       "responses": {"204": {"description": "gone"}}},
        },
        "/api/v1/auth/login": {
            "post": {"operationId": "login", "tags": ["auth"],
                     "requestBody": {"required": True, "content": {
                         "application/json": {"schema": {"type": "object"}}}},
                     "responses": {"200": {"description": "ok"}}},
        },
        "/api/v1/orders/{order_id}": {
            "get": {"operationId": "getOrder",
                    "responses": {"200": {"description": "ok"}}},
        },
        "/api/v1/files/{name}": {
            "put": {"operationId": "uploadFile",
                    "responses": {"201": {"description": "created"}}},
        },
        "/health": {"get": {"operationId": "health",
                            "responses": {"200": {"description": "ok"}}}},
        "broken-path": {"get": {"responses": {"200": {"description": "x"}}}},
    },
}
OAS31_TEXT = json.dumps(OAS31)

OAS30 = {
    "openapi": "3.0.3",
    "info": {"title": "Orders", "version": "3.0.3"},
    "paths": {
        "/orders": {"get": {"operationId": "listOrders",
                            "responses": {"200": {"description": "ok"}}},
                    "post": {"operationId": "createOrder",
                             "responses": {"201": {"description": "ok"}}}},
        "/orders/{id}": {"delete": {"operationId": "deleteOrder",
                                    "responses": {"204": {"description": "ok"}}}},
    },
}

SWAGGER2 = {
    "swagger": "2.0",
    "info": {"title": "Legacy", "version": "1.0"},
    "securityDefinitions": {"apiKey": {"type": "apiKey", "in": "header",
                                       "name": "X-Key"}},
    "security": [{"apiKey": []}],
    "paths": {
        "/things": {
            "get": {"responses": {"200": {"description": "ok",
                                          "schema": {"type": "array"}}}},
            "post": {"parameters": [{"name": "body", "in": "body",
                                     "required": True,
                                     "schema": {"type": "object"}}],
                     "responses": {"201": {"description": "ok"}}},
        },
    },
}

YAML_SPEC = """
openapi: 3.0.3
info:
  title: YAML Service
  version: "9.9.9"
paths:
  /yaml/ping:
    get:
      operationId: yamlPing
      responses:
        "200": {description: pong}
"""


def _project(client):
    register(client)
    login(client)
    return create_project(client, name="Discovery Project")


def _validate(client, project_id, content, filename=None):
    return client.post(
        f"/api/v1/projects/{project_id}/specifications/validate",
        json={"content": content, "filename": filename})


def _import_text(client, project_id, content, filename=None):
    return client.post(
        f"/api/v1/projects/{project_id}/specifications/text",
        json={"content": content, "filename": filename})


def _list(client, project_id, **params):
    return client.get(f"/api/v1/projects/{project_id}/endpoints",
                      params=params)


# ── Validation and preview ──────────────────────────────────────────────

def test_validate_openapi_31(client):
    project = _project(client)
    response = _validate(client, project["id"], OAS31_TEXT, "api.json")
    assert response.status_code == 200
    preview = response.json()
    assert preview["valid"] is True
    assert preview["title"] == "Discovery API"
    assert preview["specVersion"] == "3.1.0"
    assert preview["operationsCount"] == 6
    assert preview["pathsCount"] == 5
    assert set(preview["methods"]) == {"DELETE", "GET", "POST", "PUT"}
    assert "users" in preview["tags"] and "auth" in preview["tags"]
    assert preview["securitySchemes"][0]["key"] == "bearerAuth"
    assert preview["duplicateContentHash"] is False
    # malformed path skipped, reported, not fatal
    assert any("Malformed path" in s["reason"] for s in preview["skipped"])


def test_validate_openapi_30_json(client):
    project = _project(client)
    preview = _validate(client, project["id"], json.dumps(OAS30)).json()
    assert preview["valid"] is True
    assert preview["operationsCount"] == 3


def test_validate_swagger_2(client):
    project = _project(client)
    preview = _validate(client, project["id"], json.dumps(SWAGGER2)).json()
    assert preview["valid"] is True
    assert preview["specFormat"] == "swagger"
    assert preview["operationsCount"] == 2
    assert preview["securitySchemes"][0]["key"] == "apiKey"


def test_validate_yaml(client):
    project = _project(client)
    preview = _validate(client, project["id"], YAML_SPEC, "svc.yaml").json()
    assert preview["valid"] is True
    assert preview["title"] == "YAML Service"
    assert preview["operationsCount"] == 1


def test_validate_invalid_json_is_reported_not_500(client):
    project = _project(client)
    response = _validate(client, project["id"], "{definitely broken")
    assert response.status_code == 200
    preview = response.json()
    assert preview["valid"] is False
    assert preview["errors"]


def test_validate_unsupported_version(client):
    project = _project(client)
    response = _validate(client, project["id"],
                         json.dumps({"openapi": "2.5.0", "paths": {}}))
    assert response.status_code == 200
    preview = response.json()
    assert preview["valid"] is False
    assert any("Unsupported" in e for e in preview["errors"])


def test_validate_requires_ownership(client):
    project = _project(client)
    other = BrowserClient(app, base_url=ALLOWED_ORIGIN)
    register(other, username="intruder", email="intruder@example.com")
    login(other, username="intruder")
    response = _validate(other, project["id"], OAS31_TEXT)
    assert response.status_code == 404
    assert response.json()["error"]["code"] == "not_found"


# ── Import ──────────────────────────────────────────────────────────────

def test_import_creates_endpoints(client):
    project = _project(client)
    response = _import_text(client, project["id"], OAS31_TEXT, "api.json")
    assert response.status_code == 201
    summary = response.json()
    assert summary["totalOperations"] == 6
    assert summary["new"] == 6
    assert summary["updated"] == 0
    assert summary["unchanged"] == 0
    assert len(summary["skipped"]) == 1

    listed = _list(client, project["id"], pageSize=100)
    assert listed.status_code == 200
    assert listed.json()["total"] == 6
    # different methods on one path are separate endpoints
    paths = [(i["method"], i["path"]) for i in listed.json()["items"]]
    assert ("GET", "/api/v1/users/{user_id}") in paths
    assert ("DELETE", "/api/v1/users/{user_id}") in paths


def test_import_duplicate_is_idempotent(client):
    project = _project(client)
    _import_text(client, project["id"], OAS31_TEXT)
    response = _import_text(client, project["id"], OAS31_TEXT)
    assert response.status_code == 201
    summary = response.json()
    assert summary["new"] == 0
    assert summary["updated"] == 0
    assert summary["unchanged"] == 6
    # still exactly one row per operation
    assert _list(client, project["id"], pageSize=100).json()["total"] == 6


def test_import_changed_operation_updates_only_that_row(client):
    project = _project(client)
    _import_text(client, project["id"], OAS31_TEXT)
    changed = json.loads(OAS31_TEXT)
    changed["paths"]["/api/v1/orders/{order_id}"]["get"]["summary"] = "New summary"
    response = _import_text(client, project["id"], json.dumps(changed))
    summary = response.json()
    assert summary["updated"] == 1
    assert summary["unchanged"] == 5
    listed = _list(client, project["id"], pageSize=100).json()["items"]
    order = next(i for i in listed if i["operationId"] == "getOrder")
    detail = client.get(f"/api/v1/endpoints/{order['id']}").json()
    assert detail["summary"] == "New summary"


def test_import_never_deletes_missing_operations(client):
    project = _project(client)
    _import_text(client, project["id"], OAS31_TEXT)
    # Same root security as the original import so /health compares equal.
    smaller = {"openapi": "3.1.0", "info": {"title": "Discovery API",
                                            "version": "1"},
               "security": [{"bearerAuth": []}],
               "components": {"securitySchemes": {
                   "bearerAuth": {"type": "http", "scheme": "bearer"}}},
               "paths": {"/health": {"get": {"operationId": "health",
                                             "responses": {"200": {"description": "ok"}}}}}}
    response = _import_text(client, project["id"], json.dumps(smaller))
    assert response.json()["unchanged"] == 1  # health already present
    assert response.json()["new"] == 0
    # all six original endpoints still exist — absent ops are never deleted
    assert _list(client, project["id"], pageSize=100).json()["total"] == 6


def test_import_via_file_upload(client):
    project = _project(client)
    response = client.post(
        f"/api/v1/projects/{project['id']}/specifications",
        files={"file": ("service.yaml", io.BytesIO(YAML_SPEC.encode()),
                        "application/yaml")})
    assert response.status_code == 201
    assert response.json()["new"] == 1

    # specification history is listed with endpoint counts
    history = client.get(f"/api/v1/projects/{project['id']}/specifications")
    assert history.status_code == 200
    assert history.json()["total"] == 1
    assert history.json()["items"][0]["specTitle"] == "YAML Service"
    assert history.json()["items"][0]["endpointCount"] == 1


def test_import_duplicate_content_flag_in_preview(client):
    project = _project(client)
    _import_text(client, project["id"], OAS31_TEXT)
    preview = _validate(client, project["id"], OAS31_TEXT).json()
    assert preview["duplicateContentHash"] is True


def test_import_transaction_rolls_back_on_failure(client, monkeypatch):
    from app.core.database import SessionLocal
    from app.services import spec_service
    from sqlalchemy import func, select
    from app.models.endpoint import Endpoint
    from app.models.specification import ApiSpecification

    project = _project(client)

    def boom(*_args, **_kwargs):
        raise RuntimeError("simulated persistence failure")

    monkeypatch.setattr(spec_service.endpoint_repo, "create_endpoint", boom)

    failing = BrowserClient(app, base_url=ALLOWED_ORIGIN,
                            raise_server_exceptions=False)
    failing.cookies.update(client.cookies)
    response = _import_text(failing, project["id"], OAS31_TEXT)
    assert response.status_code == 500
    assert response.json()["error"]["code"] == "internal_error"

    # No partial rows: neither the specification nor any endpoint persisted.
    db = SessionLocal()
    try:
        assert db.execute(select(func.count()).select_from(
            ApiSpecification)).scalar_one() == 0
        assert db.execute(select(func.count()).select_from(
            Endpoint)).scalar_one() == 0
    finally:
        db.close()


def test_import_rejects_unsupported_and_invalid(client):
    project = _project(client)
    response = _import_text(client, project["id"], "{broken json")
    assert response.status_code == 400
    assert response.json()["error"]["code"] == "validation_error"
    response = _import_text(client, project["id"],
                            json.dumps({"openapi": "9.9.9", "paths": {}}))
    assert response.status_code == 400
    assert _list(client, project["id"]).json()["total"] == 0


# ── Upload limits and hostile input ─────────────────────────────────────

def test_upload_oversized_rejected(client):
    project = _project(client)
    payload = b"{" + b"a" * (2 * 1024 * 1024 + 16)
    response = client.post(
        f"/api/v1/projects/{project['id']}/specifications",
        files={"file": ("big.json", io.BytesIO(payload), "application/json")})
    assert response.status_code == 413
    assert response.json()["error"]["code"] == "payload_too_large"


def test_upload_bad_extension_rejected(client):
    project = _project(client)
    response = client.post(
        f"/api/v1/projects/{project['id']}/specifications",
        files={"file": ("malware.json.exe", io.BytesIO(b"{}"),
                        "application/json")})
    assert response.status_code == 415


def test_upload_bad_mime_rejected(client):
    project = _project(client)
    response = client.post(
        f"/api/v1/projects/{project['id']}/specifications",
        files={"file": ("api.json", io.BytesIO(b"{}"), "text/html")})
    assert response.status_code == 415


def test_upload_path_traversal_filename_sanitized(client):
    project = _project(client)
    response = client.post(
        f"/api/v1/projects/{project['id']}/specifications",
        files={"file": ("../../etc/passwd.json", io.BytesIO(OAS31_TEXT.encode()),
                        "application/json")})
    assert response.status_code == 201
    stored = client.get(
        f"/api/v1/projects/{project['id']}/specifications"
    ).json()["items"][0]["originalFilename"]
    assert "/" not in stored and ".." not in stored
    assert stored == "passwd.json"


def test_external_reference_never_fetched(client):
    project = _project(client)
    doc = {"openapi": "3.0.0", "info": {"title": "ext", "version": "1"},
           "paths": {"/x": {"get": {"responses": {"200": {"description": "ok",
               "content": {"application/json": {"schema": {"$ref":
                   "file:///etc/passwd"}}}}}}}}}
    preview = _validate(client, project["id"], json.dumps(doc)).json()
    assert preview["valid"] is True
    assert any("External reference not resolved" in w
               for w in preview["warnings"])
    # importing stores the literal marker, never fetched content
    _import_text(client, project["id"], json.dumps(doc))
    listed = _list(client, project["id"]).json()["items"]
    detail = client.get(f"/api/v1/endpoints/{listed[0]['id']}").json()
    assert detail["responses"]["200"]["content"]["application/json"]["$ref"] \
        == "file:///etc/passwd"


# ── Inventory listing, search, filters, sorting ─────────────────────────

def test_pagination(client):
    project = _project(client)
    _import_text(client, project["id"], OAS31_TEXT)
    page1 = _list(client, project["id"], page=1, pageSize=2).json()
    page2 = _list(client, project["id"], page=2, pageSize=2).json()
    page3 = _list(client, project["id"], page=3, pageSize=2).json()
    assert page1["total"] == 6 and len(page1["items"]) == 2
    assert len(page2["items"]) == 2
    assert len(page3["items"]) == 2
    ids = ({i["id"] for i in page1["items"]} | {i["id"] for i in page2["items"]}
           | {i["id"] for i in page3["items"]})
    assert len(ids) == 6  # pages do not overlap
    beyond = _list(client, project["id"], page=99, pageSize=2).json()
    assert beyond["items"] == [] and beyond["total"] == 6


def test_filter_by_method_category_tag_auth_source(client):
    project = _project(client)
    _import_text(client, project["id"], OAS31_TEXT)
    assert _list(client, project["id"], method="GET").json()["total"] == 3
    assert _list(client, project["id"],
                 category="authentication").json()["total"] == 1
    assert _list(client, project["id"], tag="users").json()["total"] == 1
    assert _list(client, project["id"], auth="required").json()["total"] == 5
    assert _list(client, project["id"], auth="none").json()["total"] == 1
    assert _list(client, project["id"],
                 source="openapi_import").json()["total"] == 6
    assert _list(client, project["id"], source="manual").json()["total"] == 0
    # invalid enum value → 422, not a silent unfiltered list
    assert _list(client, project["id"], method="YEET").status_code == 422


def test_search_by_path_summary_operation_id(client):
    project = _project(client)
    _import_text(client, project["id"], OAS31_TEXT)
    assert _list(client, project["id"], q="orders").json()["total"] == 1
    assert _list(client, project["id"], q="Fetch user").json()["total"] == 1
    assert _list(client, project["id"], q="uploadFile").json()["total"] == 1
    assert _list(client, project["id"], q="nothing-matches").json()["total"] == 0


def test_sorting(client):
    project = _project(client)
    _import_text(client, project["id"], OAS31_TEXT)
    asc = _list(client, project["id"], sort="path", order="asc").json()["items"]
    desc = _list(client, project["id"], sort="path", order="desc").json()["items"]
    assert [i["path"] for i in asc] == sorted(i["path"] for i in asc)
    assert [i["path"] for i in desc] == list(reversed([i["path"] for i in asc]))


def test_invalid_sort_field_rejected(client):
    project = _project(client)
    assert _list(client, project["id"], sort="drop_table").status_code == 422


# ── Detail view ─────────────────────────────────────────────────────────

def test_endpoint_detail_metadata(client):
    project = _project(client)
    _import_text(client, project["id"], OAS31_TEXT)
    listed = _list(client, project["id"], pageSize=100).json()["items"]
    get_user = next(i for i in listed if i["operationId"] == "getUser")
    detail = client.get(f"/api/v1/endpoints/{get_user['id']}").json()
    assert detail["method"] == "GET"
    assert detail["path"] == "/api/v1/users/{user_id}"
    assert detail["parameters"][0]["name"] == "user_id"
    assert detail["parameters"][0]["in"] == "path"
    schema = detail["responses"]["200"]["content"]["application/json"]
    assert schema["type"] == "object" and "$ref" not in schema
    assert detail["security"]["required"] == ["bearerAuth"]
    assert detail["discoverySource"] == "openapi_import"
    assert detail["specificationId"] is not None
    assert detail["projectId"] == project["id"]

    login_ep = next(i for i in listed if i["operationId"] == "login")
    login_detail = client.get(f"/api/v1/endpoints/{login_ep['id']}").json()
    assert "application/json" in login_detail["requestBody"]["content"]
    assert login_detail["requestBody"]["required"] is True


def test_endpoint_update_metadata_only(client):
    project = _project(client)
    _import_text(client, project["id"], OAS31_TEXT)
    listed = _list(client, project["id"], pageSize=100).json()["items"]
    target = listed[0]
    response = client.patch(f"/api/v1/endpoints/{target['id']}",
                            json={"category": "administrative",
                                  "tags": ["custom", "reviewed"],
                                  "summary": "Reviewed"})
    assert response.status_code == 200
    updated = response.json()
    assert updated["category"] == "administrative"
    assert updated["tags"] == ["custom", "reviewed"]
    # identity fields are not editable
    assert updated["method"] == target["method"]
    assert updated["path"] == target["path"]


def test_endpoint_update_invalid_category_rejected(client):
    project = _project(client)
    _import_text(client, project["id"], OAS31_TEXT)
    listed = _list(client, project["id"], pageSize=100).json()["items"]
    response = client.patch(f"/api/v1/endpoints/{listed[0]['id']}",
                            json={"category": "definitely-a-vulnerability"})
    assert response.status_code == 422


def test_manual_category_choice_survives_reimport(client):
    project = _project(client)
    _import_text(client, project["id"], OAS31_TEXT)
    listed = _list(client, project["id"], pageSize=100).json()["items"]
    health = next(i for i in listed if i["path"] == "/health")
    # default classification of /health is administrative
    assert health["category"] == "administrative"
    client.patch(f"/api/v1/endpoints/{health['id']}",
                 json={"category": "other"})
    _import_text(client, project["id"], OAS31_TEXT)
    again = client.get(f"/api/v1/endpoints/{health['id']}").json()
    assert again["category"] == "other"  # user choice not clobbered


# ── Manual endpoints ────────────────────────────────────────────────────

def test_manual_create_and_duplicate_conflict(client):
    project = _project(client)
    response = client.post(f"/api/v1/projects/{project['id']}/endpoints",
                           json={"method": "GET", "path": "/manual/thing",
                                 "summary": "Hand recorded"})
    assert response.status_code == 201
    created = response.json()
    assert created["discoverySource"] == "manual"
    assert created["specificationId"] is None

    duplicate = client.post(f"/api/v1/projects/{project['id']}/endpoints",
                            json={"method": "GET", "path": "/manual/thing"})
    assert duplicate.status_code == 409
    # different method on same path is fine
    ok = client.post(f"/api/v1/projects/{project['id']}/endpoints",
                     json={"method": "POST", "path": "/manual/thing"})
    assert ok.status_code == 201


def test_manual_malformed_path_rejected(client):
    project = _project(client)
    response = client.post(f"/api/v1/projects/{project['id']}/endpoints",
                           json={"method": "GET", "path": "no-leading-slash"})
    assert response.status_code == 422
    response = client.post(f"/api/v1/projects/{project['id']}/endpoints",
                           json={"method": "GET", "path": "/a/../b"})
    assert response.status_code == 422


def test_endpoint_delete(client):
    project = _project(client)
    _import_text(client, project["id"], OAS31_TEXT)
    listed = _list(client, project["id"], pageSize=100).json()["items"]
    response = client.delete(f"/api/v1/endpoints/{listed[0]['id']}")
    assert response.status_code == 204
    assert client.get(
        f"/api/v1/endpoints/{listed[0]['id']}").status_code == 404
    assert _list(client, project["id"],
                 pageSize=100).json()["total"] == len(listed) - 1


# ── Specification history ───────────────────────────────────────────────

def test_delete_specification_keeps_endpoints(client):
    project = _project(client)
    _import_text(client, project["id"], OAS31_TEXT)
    history = client.get(f"/api/v1/projects/{project['id']}/specifications")
    spec_id = history.json()["items"][0]["id"]
    response = client.delete(f"/api/v1/specifications/{spec_id}")
    assert response.status_code == 204
    # inventory survives; the link is severed (SET NULL)
    listed = _list(client, project["id"], pageSize=100).json()["items"]
    assert len(listed) == 6
    assert all(i["specificationId"] is None for i in listed)
    assert client.get(
        f"/api/v1/specifications/{spec_id}").status_code == 404


# ── Dashboard summary ───────────────────────────────────────────────────

def test_inventory_summary(client):
    project = _project(client)
    response = client.get("/api/v1/endpoints/summary")
    assert response.status_code == 200
    assert response.json() == {"total": 0, "byMethod": {}, "byCategory": {}}
    _import_text(client, project["id"], OAS31_TEXT)
    summary = client.get("/api/v1/endpoints/summary").json()
    assert summary["total"] == 6
    assert summary["byMethod"]["GET"] == 3
    assert summary["byCategory"]["authentication"] == 1


# ── Authorization ───────────────────────────────────────────────────────

def test_cross_user_access_is_404_everywhere(client):
    project = _project(client)
    _import_text(client, project["id"], OAS31_TEXT)
    listed = _list(client, project["id"], pageSize=100).json()["items"]
    endpoint_id = listed[0]["id"]

    other = BrowserClient(app, base_url=ALLOWED_ORIGIN)
    register(other, username="mallory", email="mallory@example.com")
    login(other, username="mallory")

    assert other.get(
        f"/api/v1/projects/{project['id']}/endpoints").status_code == 404
    assert other.get(
        f"/api/v1/projects/{project['id']}/specifications").status_code == 404
    assert other.post(
        f"/api/v1/projects/{project['id']}/specifications/text",
        json={"content": OAS31_TEXT}).status_code == 404
    assert other.get(f"/api/v1/endpoints/{endpoint_id}").status_code == 404
    assert other.patch(f"/api/v1/endpoints/{endpoint_id}",
                       json={"summary": "x"}).status_code == 404
    assert other.delete(
        f"/api/v1/endpoints/{endpoint_id}").status_code == 404
    # their own inventory is empty — no leakage of the other project's data
    own_project = create_project(other, name="Mallory Project")
    assert other.get(
        f"/api/v1/projects/{own_project['id']}/endpoints").json()["total"] == 0
    assert other.get("/api/v1/endpoints/summary").json()["total"] == 0


def test_unauthenticated_requests_rejected(client):
    project = _project(client)
    from fastapi.testclient import TestClient
    anon = TestClient(app, base_url=ALLOWED_ORIGIN)
    assert anon.get(
        f"/api/v1/projects/{project['id']}/endpoints").status_code == 401
    assert anon.get("/api/v1/endpoints/summary").status_code == 401
    # State-changing route: with a compliant Origin the request reaches the
    # auth layer (401); without one CSRF rejects it first (403). Either way
    # the anonymous caller never sees project data.
    assert anon.post(
        f"/api/v1/projects/{project['id']}/specifications/validate",
        json={"content": OAS31_TEXT},
        headers={"origin": ALLOWED_ORIGIN}).status_code == 401
    assert anon.post(
        f"/api/v1/projects/{project['id']}/specifications/validate",
        json={"content": OAS31_TEXT}).status_code == 403


def test_unknown_project_and_endpoint_are_404(client):
    register(client)
    login(client)
    missing = uuid.uuid4()
    assert client.get(
        f"/api/v1/projects/{missing}/endpoints").status_code == 404
    assert client.get(f"/api/v1/endpoints/{missing}").status_code == 404
