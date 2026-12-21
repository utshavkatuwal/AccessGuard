"""OpenAPI parser unit tests (Phase 3).

Pure-function coverage for parsing, validation, extraction, classification,
and the safety limits — no database or HTTP involved.
"""

from __future__ import annotations

import json

from app.core.openapi_parser import (
    MAX_SPEC_BYTES,
    classify_operation,
    normalize_path,
    parse_specification,
)

OAS31_DOC = {
    "openapi": "3.1.0",
    "info": {"title": "Pet Store", "version": "1.2.0"},
    "security": [{"bearerAuth": []}],
    "components": {
        "securitySchemes": {
            "bearerAuth": {"type": "http", "scheme": "bearer"},
            "apiKey": {"type": "apiKey", "in": "header", "name": "X-Key"},
        },
        "schemas": {"User": {"type": "object", "properties": {"id": {"type": "string"}}}},
    },
    "paths": {
        "/api/v1/users/{user_id}": {
            "get": {
                "operationId": "getUser",
                "summary": "Fetch user",
                "tags": ["users"],
                "parameters": [{"name": "user_id", "in": "path", "required": True,
                                "schema": {"type": "string"}}],
                "responses": {"200": {"description": "OK", "content": {
                    "application/json": {"schema": {"$ref": "#/components/schemas/User"}}}}},
            },
            "delete": {"operationId": "deleteUser", "security": [],
                       "responses": {"204": {"description": "gone"}}},
        },
        "/api/v1/auth/login": {
            "post": {"operationId": "login", "tags": ["auth"],
                     "requestBody": {"required": True, "content": {
                         "application/json": {"schema": {"type": "object"}}}},
                     "responses": {"200": {"description": "ok"}}},
        },
        "malformed-no-slash": {"get": {"responses": {"200": {"description": "x"}}}},
        "/../etc/passwd": {"get": {"responses": {"200": {"description": "x"}}}},
        "/api/v1/dup": {"get": {"operationId": "a",
                                "responses": {"200": {"description": "x"}}}},
        "/api/v1/dup/": {"get": {"operationId": "b",
                                 "responses": {"200": {"description": "x"}}}},
    },
}

OAS30_DOC = {
    "openapi": "3.0.3",
    "info": {"title": "Orders API", "version": "3.0.1"},
    "paths": {
        "/orders": {
            "get": {"operationId": "listOrders", "deprecated": True,
                    "parameters": [{"name": "limit", "in": "query",
                                    "schema": {"type": "integer"}}],
                    "responses": {"200": {"description": "ok"}}},
            "post": {"operationId": "createOrder",
                     "responses": {"201": {"description": "created"}}},
        },
        "/orders/{id}": {
            "get": {"operationId": "getOrder",
                    "responses": {"200": {"description": "ok"}}},
            "delete": {"operationId": "deleteOrder",
                       "responses": {"204": {"description": "gone"}}},
        },
    },
}

SWAGGER2_DOC = {
    "swagger": "2.0",
    "info": {"title": "Legacy API", "version": "1.0"},
    "host": "example.test",
    "basePath": "/v2",
    "securityDefinitions": {
        "apiKey": {"type": "apiKey", "in": "header", "name": "X-Key"}},
    "security": [{"apiKey": []}],
    "paths": {
        "/things": {
            "get": {"responses": {"200": {"description": "ok",
                                          "schema": {"type": "array"}}}},
            "post": {"parameters": [
                {"name": "body", "in": "body", "required": True,
                 "schema": {"type": "object"}}],
                "responses": {"201": {"description": "made"}}},
        },
        "/things/{id}": {
            "delete": {"parameters": [
                {"name": "id", "in": "path", "required": True,
                 "type": "string"}],
                "responses": {"204": {"description": "gone"}}},
        },
    },
}

YAML_30 = """
openapi: 3.0.3
info:
  title: YAML API
  version: "2.0"
paths:
  /ping:
    get:
      operationId: ping
      responses:
        "200":
          description: pong
"""


# ── Valid documents ─────────────────────────────────────────────────────

def test_openapi_31_parses():
    result = parse_specification(json.dumps(OAS31_DOC))
    assert result.ok, result.errors
    assert result.spec_format == "openapi"
    assert result.spec_version == "3.1.0"
    assert result.title == "Pet Store"
    assert result.paths_count == 3
    assert len(result.operations) == 4  # malformed + traversal + dup skipped
    assert result.methods == ["DELETE", "GET", "POST"]
    assert set(result.security_schemes) == {"bearerAuth", "apiKey"}


def test_openapi_30_parses():
    result = parse_specification(json.dumps(OAS30_DOC))
    assert result.ok, result.errors
    assert result.spec_version == "3.0.3"
    assert len(result.operations) == 4
    # GET and DELETE on the same path are distinct operations
    methods = {(o.method, o.path) for o in result.operations}
    assert ("GET", "/orders/{id}") in methods
    assert ("DELETE", "/orders/{id}") in methods


def test_swagger2_translates():
    result = parse_specification(json.dumps(SWAGGER2_DOC))
    assert result.ok, result.errors
    assert result.spec_format == "swagger"
    assert result.spec_version == "2.0"
    assert len(result.operations) == 3
    post = next(o for o in result.operations if o.method == "POST")
    assert post.request_body is not None
    assert "application/json" in post.request_body["content"]
    delete = next(o for o in result.operations if o.method == "DELETE")
    assert delete.parameters[0]["name"] == "id"
    get = next(o for o in result.operations if o.method == "GET")
    # root-level security is inherited
    assert get.security == {"required": ["apiKey"], "optional": [],
                            "inherited": True}


def test_yaml_document_parses():
    result = parse_specification(YAML_30)
    assert result.ok, result.errors
    assert result.title == "YAML API"
    assert result.operations[0].path == "/ping"


# ── Rejections ──────────────────────────────────────────────────────────

def test_empty_input_rejected():
    assert not parse_specification("").ok
    assert not parse_specification("   \n  ").ok


def test_invalid_json_rejected():
    result = parse_specification("{not json")
    assert not result.ok
    assert "JSON or YAML" in result.errors[0]


def test_unsupported_openapi_version_rejected():
    result = parse_specification(json.dumps({"openapi": "4.0.0",
                                             "paths": {}}))
    assert not result.ok
    assert "Unsupported OpenAPI version" in result.errors[0]


def test_unsupported_swagger_version_rejected():
    result = parse_specification(json.dumps({"swagger": "1.2", "paths": {}}))
    assert not result.ok
    assert "Unsupported Swagger version" in result.errors[0]


def test_missing_version_field_rejected():
    result = parse_specification(json.dumps({"info": {}, "paths": {}}))
    assert not result.ok
    assert "missing the 'openapi' or 'swagger'" in result.errors[0]


def test_missing_paths_rejected():
    result = parse_specification(json.dumps({"openapi": "3.0.0",
                                             "info": {"title": "x"}}))
    assert not result.ok
    assert "no 'paths'" in result.errors[0]


def test_empty_paths_rejected():
    result = parse_specification(json.dumps({"openapi": "3.0.0",
                                             "paths": {}}))
    assert not result.ok


def test_no_valid_operations_rejected():
    result = parse_specification(json.dumps(
        {"openapi": "3.0.0", "paths": {"bad path": {}}}))
    assert not result.ok
    assert any("No valid operations" in e for e in result.errors)


def test_deeply_nested_document_rejected():
    doc = {"openapi": "3.0.0", "paths": {}}
    node = doc
    for _ in range(200):
        node["child"] = {}
        node = node["child"]
    result = parse_specification(json.dumps(doc))
    assert not result.ok
    assert "nested" in result.errors[0]


def test_yaml_anchor_bomb_rejected():
    # Many anchors → rejected before PyYAML expands them.
    text = "openapi: 3.0.0\npaths: {}\n" + "".join(
        f"a{i}: &a{i} x\n" for i in range(150))
    result = parse_specification(text)
    assert not result.ok
    assert "anchors" in result.errors[0]


# ── Extraction ──────────────────────────────────────────────────────────

def test_parameters_request_body_responses_extracted():
    result = parse_specification(json.dumps(OAS31_DOC))
    get_user = next(o for o in result.operations if o.operation_id == "getUser")
    assert get_user.parameters == [{
        "name": "user_id", "in": "path", "required": True,
        "description": "", "deprecated": False,
        "schema": {"type": "string"}}]
    schema = get_user.responses["200"]["content"]["application/json"]
    assert schema.get("type") == "object"  # local $ref inlined
    assert "$ref" not in schema

    login = next(o for o in result.operations if o.operation_id == "login")
    assert login.request_body["required"] is True
    assert "application/json" in login.request_body["content"]


def test_security_metadata_extraction():
    result = parse_specification(json.dumps(OAS31_DOC))
    get_user = next(o for o in result.operations if o.operation_id == "getUser")
    assert get_user.security["required"] == ["bearerAuth"]
    assert get_user.security["inherited"] is True
    delete = next(o for o in result.operations if o.operation_id == "deleteUser")
    assert delete.security == {"required": [], "optional": [],
                               "inherited": False}  # explicit "no auth"


def test_optional_security_moves_names_to_optional():
    doc = {"openapi": "3.0.0", "info": {"title": "t", "version": "1"},
           "components": {"securitySchemes": {"key": {"type": "apiKey"}}},
           "paths": {"/x": {"get": {"security": [{"key": []}, {}],
                                    "responses": {"200": {"description": "ok"}}}}}}
    result = parse_specification(json.dumps(doc))
    assert result.ok, result.errors
    op = result.operations[0]
    assert op.security["required"] == []
    assert op.security["optional"] == ["key"]


def test_deprecated_flag_extracted():
    result = parse_specification(json.dumps(OAS30_DOC))
    op = next(o for o in result.operations if o.operation_id == "listOrders")
    assert op.deprecated is True


def test_path_level_parameters_merge():
    doc = {"openapi": "3.0.0", "info": {"title": "t", "version": "1"},
           "paths": {"/x/{id}": {
               "parameters": [{"name": "id", "in": "path", "required": True,
                               "schema": {"type": "string"}}],
               "get": {"parameters": [{"name": "verbose", "in": "query",
                                       "schema": {"type": "boolean"}}],
                       "responses": {"200": {"description": "ok"}}}}}}
    result = parse_specification(json.dumps(doc))
    names = {p["name"] for p in result.operations[0].parameters}
    assert names == {"id", "verbose"}


# ── Duplicates and malformed paths ─────────────────────────────────────

def test_duplicate_operation_skipped_not_duplicated():
    result = parse_specification(json.dumps(OAS31_DOC))
    keys = [(o.method, o.path) for o in result.operations]
    assert len(keys) == len(set(keys))
    dup = [s for s in result.skipped if "Duplicate" in s["reason"]]
    assert len(dup) == 1 and dup[0]["path"] == "/api/v1/dup"


def test_malformed_paths_skipped():
    result = parse_specification(json.dumps(OAS31_DOC))
    skipped_paths = {s["path"] for s in result.skipped}
    assert "malformed-no-slash" in skipped_paths
    assert "/../etc/passwd" in skipped_paths


def test_normalize_path_rules():
    assert normalize_path("/api//v1/users/") == "/api/v1/users"
    assert normalize_path("/ok/{id}") == "/ok/{id}"
    assert normalize_path("no-slash") is None
    assert normalize_path("/a/../b") is None
    assert normalize_path("/a\\b") is None
    assert normalize_path("/has space") is None
    assert normalize_path("/x{unclosed") is None
    assert normalize_path("http://evil.test/x") is None
    assert normalize_path("/" + "a" * 600) is None


# ── External references (never fetched) ─────────────────────────────────

def test_external_ref_warned_never_resolved():
    doc = {"openapi": "3.0.0", "info": {"title": "t", "version": "1"},
           "paths": {"/x": {"get": {"responses": {"200": {"description": "ok",
               "content": {"application/json": {"schema": {"$ref":
                   "http://169.254.169.254/latest/meta-data/"}}}}}}}}}
    result = parse_specification(json.dumps(doc))
    assert result.ok, result.errors
    assert any("External reference not resolved" in w for w in result.warnings)
    schema = result.operations[0].responses["200"]["content"]["application/json"]
    # left as a literal marker, never replaced with fetched content
    assert schema["$ref"].startswith("http://")


def test_circular_ref_not_exploded():
    doc = {"openapi": "3.0.0", "info": {"title": "t", "version": "1"},
           "components": {"schemas": {"A": {"type": "object",
                                            "properties": {"a": {"$ref": "#/components/schemas/A"}}}}},
           "paths": {"/x": {"get": {"responses": {"200": {"description": "ok",
               "content": {"application/json": {"schema":
                   {"$ref": "#/components/schemas/A"}}}}}}}}}
    result = parse_specification(json.dumps(doc))
    assert result.ok, result.errors
    assert any("Circular reference" in w for w in result.warnings)


def test_unresolved_local_ref_warned():
    doc = {"openapi": "3.0.0", "info": {"title": "t", "version": "1"},
           "paths": {"/x": {"get": {"responses": {"200": {"description": "ok",
               "content": {"application/json": {"schema":
                   {"$ref": "#/components/schemas/Missing"}}}}}}}}}
    result = parse_specification(json.dumps(doc))
    assert result.ok
    assert any("Unresolved local reference" in w for w in result.warnings)


# ── Classification (labels, never vulnerability claims) ─────────────────

def test_classification_rules():
    cases = [
        ("POST", "/api/v1/auth/login", None, [], "authentication"),
        ("POST", "/oauth/token", None, [], "authentication"),
        ("GET", "/api/v1/users", None, [], "user_management"),
        ("GET", "/api/v1/roles", None, [], "user_management"),
        ("POST", "/api/v1/files/upload", None, [], "file_operations"),
        ("GET", "/health", None, [], "administrative"),
        ("GET", "/api/v1/system/config", None, [], "administrative"),
        ("GET", "/api/v1/orders", None, [], "resource_management"),
        ("OPTIONS", "/", None, [], "other"),
    ]
    for method, path, op_id, tags, expected in cases:
        assert classify_operation(method, path, op_id, tags) == expected, \
            (method, path, expected)


def test_classification_prefers_authentication_over_users():
    assert classify_operation("POST", "/users/login", None, []) == \
        "authentication"


def test_tags_feed_classification():
    assert classify_operation("GET", "/x/y", None, ["File Management"]) == \
        "file_operations"


def test_placeholder_segments_are_not_semantic():
    # {user_id} must not push a neutral path into user_management.
    assert classify_operation("GET", "/api/v1/widgets/{widget_id}",
                              None, []) == "resource_management"


# ── Limits ──────────────────────────────────────────────────────────────

def test_size_constant_is_two_mib():
    assert MAX_SPEC_BYTES == 2 * 1024 * 1024
