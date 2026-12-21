"""OpenAPI/Swagger parsing for the endpoint discovery engine.

Security posture (Phase 3 is parse-only, never active):
- Parses text in memory only. Nothing is written to disk, no uploaded
  content is ever executed, and no HTTP request is ever made from here.
- YAML is loaded with ``yaml.safe_load`` only, guarded by input-size,
  anchor-count, and nesting-depth limits (documented DoS boundaries).
- ``$ref`` resolution is strictly LOCAL: only ``#/...`` JSON-pointers are
  followed (depth- and count-limited, cycle-checked). External references
  — http(s), file://, relative paths — are reported as warnings and never
  retrieved.
- Classification produces a transparent category LABEL from spec metadata.
  It is never a vulnerability claim.

Supported documents: OpenAPI 3.0.x, 3.1.x, and Swagger 2.0 (translated
into the same operation model).
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from typing import Any

import yaml

# ── Document limits (defense-in-depth against oversized/hostile input) ──
MAX_SPEC_BYTES = 2 * 1024 * 1024       # 2 MiB, enforced by callers too
MAX_PATHS = 2000
MAX_OPERATIONS = 5000
MAX_RESPONSE_CODES = 50
MAX_REF_DEPTH = 10
MAX_REF_RESOLUTIONS = 5000
MAX_YAML_ANCHORS = 100
MAX_NESTING_DEPTH = 64
MAX_PATH_LENGTH = 500                  # matches the endpoints.path column

HTTP_METHODS = ("get", "put", "post", "delete", "options", "head", "patch", "trace")
SWAGGER2_METHODS = ("get", "put", "post", "delete", "options", "head", "patch")
CRUD_METHODS = {"get", "post", "put", "patch", "delete"}

# ── Transparent classification rules ────────────────────────────────────
# Checked in this order against tags, operationId, and the first path
# segments (each split on separators and camelCase). First match wins.
CATEGORY_AUTH = "authentication"
CATEGORY_USERS = "user_management"
CATEGORY_FILES = "file_operations"
CATEGORY_ADMIN = "administrative"
CATEGORY_RESOURCES = "resource_management"
CATEGORY_OTHER = "other"

_AUTH_TOKENS = {
    "auth", "authorization", "login", "logout", "signin", "signup", "signon",
    "oauth", "oidc", "sso", "token", "tokens", "refresh", "session",
    "sessions", "password", "passwd", "mfa", "otp", "register", "registration",
}
_USER_TOKENS = {
    "user", "users", "account", "accounts", "member", "members", "role",
    "roles", "permission", "permissions", "profile", "profiles", "group",
    "groups", "invite", "invites", "membership", "memberships",
}
_FILE_TOKENS = {
    "file", "files", "upload", "uploads", "download", "downloads",
    "attachment", "attachments", "media", "document", "documents",
    "storage", "blob", "blobs", "image", "images", "avatar", "avatars",
}
_ADMIN_TOKENS = {
    "admin", "administrator", "system", "internal", "config", "configuration",
    "settings", "setting", "health", "healthz", "metrics", "metric", "debug",
    "maintenance", "flag", "flags", "status", "version", "info", "ping",
    "ready", "readiness", "live", "liveness", "console", "ops",
}


@dataclass
class Operation:
    """One discovered operation, normalized across spec versions."""

    method: str
    path: str
    operation_id: str | None = None
    summary: str = ""
    description: str = ""
    tags: list[str] = field(default_factory=list)
    parameters: list[dict] = field(default_factory=list)
    request_body: dict | None = None
    responses: dict = field(default_factory=dict)
    security: dict = field(default_factory=dict)
    deprecated: bool = False

    def to_dict(self) -> dict:
        return {
            "method": self.method,
            "path": self.path,
            "operation_id": self.operation_id,
            "summary": self.summary,
            "description": self.description,
            "tags": self.tags,
            "parameters": self.parameters,
            "request_body": self.request_body,
            "responses": self.responses,
            "security": self.security,
            "deprecated": self.deprecated,
        }


@dataclass
class ParseResult:
    """Outcome of parsing one specification document."""

    ok: bool
    errors: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    # skipped operations: {"path", "method", "reason"}
    skipped: list[dict] = field(default_factory=list)
    spec_format: str = ""
    spec_version: str = ""
    title: str = ""
    version: str = ""
    paths_count: int = 0
    operations: list[Operation] = field(default_factory=list)
    methods: list[str] = field(default_factory=list)
    tags: list[str] = field(default_factory=list)
    security_schemes: dict[str, dict] = field(default_factory=dict)


# ── Loading ─────────────────────────────────────────────────────────────


def _load_document(text: str) -> tuple[Any, str | None]:
    """Parse text as JSON, then YAML. Returns (document, error)."""
    if not text.strip():
        return None, "Specification is empty."
    try:
        return json.loads(text), None
    except json.JSONDecodeError:
        pass
    except RecursionError:
        return None, "Specification is too deeply nested to parse."
    # JSON failed — try YAML (safe loader only; no arbitrary constructors).
    anchors = len(re.findall(r"(?m)^\s*&\w+|&\w+\s", text))
    if anchors > MAX_YAML_ANCHORS:
        return None, (f"YAML document declares too many anchors "
                      f"({anchors} > {MAX_YAML_ANCHORS}).")
    try:
        doc = yaml.safe_load(text)
    except yaml.YAMLError as exc:
        # Message from PyYAML is parser-level; keep it generic and free of
        # internal paths.
        detail = str(exc).splitlines()[0][:200] if str(exc) else "parse error"
        return None, f"Specification is not valid JSON or YAML ({detail})."
    except RecursionError:
        return None, "Specification is too deeply nested to parse."
    if doc is None:
        return None, "Specification is empty."
    return doc, None


def _check_nesting(node: Any, depth: int = 0) -> str | None:
    if depth > MAX_NESTING_DEPTH:
        return f"Specification is nested deeper than {MAX_NESTING_DEPTH} levels."
    if isinstance(node, dict):
        for value in node.values():
            err = _check_nesting(value, depth + 1)
            if err:
                return err
    elif isinstance(node, list):
        for value in node:
            err = _check_nesting(value, depth + 1)
            if err:
                return err
    return None


# ── Local $ref resolution (never external) ──────────────────────────────


def _json_pointer(doc: Any, ref: str) -> Any | None:
    """Resolve a local JSON pointer like ``#/components/schemas/Foo``."""
    if not ref.startswith("#/"):
        return None
    node = doc
    for raw in ref[2:].split("/"):
        token = raw.replace("~1", "/").replace("~0", "~")
        if isinstance(node, dict) and token in node:
            node = node[token]
        elif isinstance(node, list) and token.isdigit() and int(token) < len(node):
            node = node[int(token)]
        else:
            return None
    return node


def _resolve_refs(doc: Any, node: Any, warnings: list[str], state: dict,
                  depth: int = 0, stack: tuple[str, ...] = ()) -> Any:
    """Recursively inline local $refs; leave external refs untouched."""
    if depth > MAX_REF_DEPTH:
        return node
    if isinstance(node, dict):
        ref = node.get("$ref")
        if isinstance(ref, str):
            if not ref.startswith("#"):
                warnings.append(
                    f"External reference not resolved (never fetched): {ref[:160]}"
                )
                return dict(node)
            if ref in stack:
                warnings.append(f"Circular reference not resolved: {ref[:160]}")
                return dict(node)
            if state["resolutions"] >= MAX_REF_RESOLUTIONS:
                warnings.append("Reference resolution limit reached; "
                                "remaining references left as-is.")
                return dict(node)
            target = _json_pointer(doc, ref)
            if target is None:
                warnings.append(f"Unresolved local reference: {ref[:160]}")
                return dict(node)
            state["resolutions"] += 1
            resolved = _resolve_refs(doc, target, warnings, state,
                                     depth + 1, stack + (ref,))
            if isinstance(resolved, dict):
                # 3.1 allows summary/description beside $ref — keep them.
                merged = dict(resolved)
                merged.update({k: v for k, v in node.items() if k != "$ref"})
                return merged
            return resolved
        return {k: _resolve_refs(doc, v, warnings, state, depth + 1, stack)
                for k, v in node.items()}
    if isinstance(node, list):
        return [_resolve_refs(doc, item, warnings, state, depth + 1, stack)
                for item in node]
    return node


# ── Document validation ─────────────────────────────────────────────────


def _detect_version(doc: Any) -> tuple[str, str, str | None]:
    """Return (spec_format, spec_version, error)."""
    if not isinstance(doc, dict):
        return "", "", ("Specification must be a JSON/YAML object "
                        "describing an API.")
    if not doc:
        return "", "", "Specification is empty."
    openapi = doc.get("openapi")
    if isinstance(openapi, str):
        if openapi.startswith(("3.0", "3.1")):
            return "openapi", openapi, None
        return "", "", (f"Unsupported OpenAPI version '{openapi[:20]}'. "
                        "Supported: 3.0.x, 3.1.x, and Swagger 2.0.")
    swagger = doc.get("swagger")
    if isinstance(swagger, str):
        if swagger.startswith("2.0"):
            return "swagger", swagger, None
        return "", "", (f"Unsupported Swagger version '{swagger[:20]}'. "
                        "Supported: 3.0.x, 3.1.x, and Swagger 2.0.")
    return "", "", ("Not an OpenAPI or Swagger document: missing the "
                    "'openapi' or 'swagger' version field.")


def normalize_path(raw: Any) -> str | None:
    """Normalize a spec path; None means malformed (operation is skipped)."""
    if not isinstance(raw, str) or not raw:
        return None
    if len(raw) > MAX_PATH_LENGTH:
        return None
    if not raw.startswith("/"):
        return None
    if any(ch in raw for ch in ("\x00", "\\", " ", "<", ">", '"')):
        return None
    if "://" in raw:
        return None
    path = re.sub(r"/{2,}", "/", raw)
    if len(path) > 1:
        path = path.rstrip("/")
    for segment in path.split("/"):
        if segment in (".", ".."):
            return None
        if segment and (segment.count("{") != segment.count("}")
                        or not re.fullmatch(r"[A-Za-z0-9_\-.{}\[\]$%~]*",
                                            segment)):
            return None
    return path


def _split_tokens(value: str) -> set[str]:
    """Split a tag/operationId/path segment into lowercase tokens."""
    spaced = re.sub(r"(?<=[a-z0-9])(?=[A-Z])", " ", value or "")
    return {t for t in re.split(r"[-_./\s]+", spaced.lower()) if t}


def classify_operation(method: str, path: str, operation_id: str | None,
                       tags: list[str]) -> str:
    """Transparent, deterministic category label from available metadata.

    This is an organization label only — it never asserts that an endpoint
    is vulnerable, and path shape alone never implies a security finding.
    """
    tokens: set[str] = set()
    for tag in tags:
        tokens |= _split_tokens(tag)
    tokens |= _split_tokens(operation_id or "")
    segments = [s for s in path.split("/") if s][:5]
    for segment in segments:
        tokens |= _split_tokens(segment)
    if tokens & _AUTH_TOKENS:
        return CATEGORY_AUTH
    if tokens & _USER_TOKENS:
        return CATEGORY_USERS
    if tokens & _FILE_TOKENS:
        return CATEGORY_FILES
    if tokens & _ADMIN_TOKENS:
        return CATEGORY_ADMIN
    if method.lower() in CRUD_METHODS:
        return CATEGORY_RESOURCES
    return CATEGORY_OTHER


# ── Field extractors ────────────────────────────────────────────────────


def _trim(value: Any, limit: int) -> str:
    return value.strip()[:limit] if isinstance(value, str) else ""


def _extract_parameters(raw_params: Any, spec_format: str) -> list[dict]:
    """Normalize path/query/header/cookie parameters across versions."""
    out: list[dict] = []
    if not isinstance(raw_params, list):
        return out
    for param in raw_params:
        if not isinstance(param, dict):
            continue
        location = param.get("in")
        if location not in ("path", "query", "header", "cookie"):
            continue  # body/formData handled by request-body extraction
        name = param.get("name")
        if not isinstance(name, str) or not name:
            continue
        if spec_format == "swagger":
            schema = {k: param[k] for k in
                      ("type", "format", "enum", "default", "items")
                      if k in param}
        else:
            schema = param.get("schema") if isinstance(param.get("schema"),
                                                       dict) else {}
        out.append({
            "name": name[:255],
            "in": location,
            "required": bool(param.get("required", location == "path")),
            "description": _trim(param.get("description"), 500),
            "deprecated": bool(param.get("deprecated", False)),
            "schema": schema if isinstance(schema, dict) else {},
        })
    return out


def _extract_request_body(op: dict, spec_format: str) -> dict | None:
    if spec_format == "swagger":
        body_param = next(
            (p for p in op.get("parameters", [])
             if isinstance(p, dict) and p.get("in") == "body"), None)
        form_params = [p for p in op.get("parameters", [])
                       if isinstance(p, dict) and p.get("in") == "formData"]
        consumes = op.get("consumes") or ["application/json"]
        if body_param is not None:
            schema = body_param.get("schema") if isinstance(
                body_param.get("schema"), dict) else {}
            return {
                "description": _trim(body_param.get("description"), 500),
                "required": bool(body_param.get("required", False)),
                "content": {consumes[0]: schema},
            }
        if form_params:
            properties = {}
            required = []
            for p in form_params:
                pname = p.get("name")
                if not isinstance(pname, str) or not pname:
                    continue
                properties[pname[:255]] = {
                    k: p[k] for k in ("type", "format", "enum", "items")
                    if k in p
                }
                if p.get("required"):
                    required.append(pname[:255])
            media = ("application/x-www-form-urlencoded"
                     if "multipart/form-data" not in consumes else consumes[0])
            return {
                "description": "",
                "required": bool(required),
                "content": {media: {"type": "object",
                                    "properties": properties,
                                    "required": required}},
            }
        return None
    body = op.get("requestBody")
    if not isinstance(body, dict):
        return None
    content = body.get("content")
    trimmed_content = {}
    if isinstance(content, dict):
        for media, media_obj in list(content.items())[:MAX_RESPONSE_CODES]:
            if isinstance(media, str):
                schema = (media_obj or {}).get("schema") if isinstance(
                    media_obj, dict) else None
                trimmed_content[media[:120]] = schema if isinstance(
                    schema, dict) else {}
    return {
        "description": _trim(body.get("description"), 500),
        "required": bool(body.get("required", False)),
        "content": trimmed_content,
    }


def _extract_responses(raw_responses: Any, spec_format: str) -> dict:
    out: dict = {}
    if not isinstance(raw_responses, dict):
        return out
    for code, resp in list(raw_responses.items())[:MAX_RESPONSE_CODES]:
        code_str = str(code)[:8]
        if not isinstance(resp, dict):
            out[code_str] = {"description": ""}
            continue
        entry: dict[str, Any] = {
            "description": _trim(resp.get("description"), 500),
        }
        if spec_format == "swagger":
            schema = resp.get("schema")
            if isinstance(schema, dict):
                entry["content"] = {"application/json": schema}
        else:
            content = resp.get("content")
            if isinstance(content, dict):
                entry["content"] = {
                    mt[:120]: (obj.get("schema") if isinstance(obj, dict)
                               and isinstance(obj.get("schema"), dict) else {})
                    for mt, obj in list(content.items())[:MAX_RESPONSE_CODES]
                }
        out[code_str] = entry
    return out


def _extract_security(op: dict, root_security: Any) -> dict:
    """Normalize auth requirements: alternatives are OR, names within an
    entry are AND. An empty entry means auth is optional for this op."""
    if isinstance(op.get("security"), list):
        raw = op["security"]
        inherited = False
    elif isinstance(root_security, list):
        raw = root_security
        inherited = True
    else:
        raw = []
        inherited = False
    required: list[str] = []
    optional: list[str] = []
    optional_present = False
    for entry in raw:
        if not isinstance(entry, dict):
            continue
        if not entry:
            optional_present = True
            continue
        for name in entry:
            if isinstance(name, str) and name not in required:
                required.append(name[:64])
    if optional_present:
        # Auth may be skipped — names move to "optional".
        optional = required
        required = []
    return {"required": required, "optional": optional,
            "inherited": inherited}


def _extract_security_schemes(doc: dict, spec_format: str) -> dict[str, dict]:
    if spec_format == "swagger":
        raw = doc.get("securityDefinitions")
    else:
        components = doc.get("components")
        raw = components.get("securitySchemes") if isinstance(
            components, dict) else None
    schemes: dict[str, dict] = {}
    if isinstance(raw, dict):
        for name, scheme in list(raw.items())[:100]:
            if not isinstance(scheme, dict):
                continue
            entry = {"type": str(scheme.get("type", ""))[:32]}
            for key in ("scheme", "name", "in", "flow", "openIdConnectUrl"):
                if isinstance(scheme.get(key), str):
                    entry[key] = scheme[key][:200]
            schemes[str(name)[:64]] = entry
    return schemes


# ── Operation iteration ─────────────────────────────────────────────────


def _walk_paths(doc: dict, spec_format: str, result: ParseResult) -> None:
    paths = doc.get("paths")
    if not isinstance(paths, dict) or not paths:
        result.errors.append("Specification contains no 'paths' object.")
        return
    if len(paths) > MAX_PATHS:
        result.errors.append(
            f"Specification declares {len(paths)} paths "
            f"(limit {MAX_PATHS}).")
        return
    root_security = doc.get("security")
    seen: set[tuple[str, str]] = set()
    methods = SWAGGER2_METHODS if spec_format == "swagger" else HTTP_METHODS

    for raw_path, item in paths.items():
        norm = normalize_path(raw_path)
        if norm is None:
            result.skipped.append({"path": str(raw_path)[:500], "method": "*",
                                   "reason": "Malformed path."})
            continue
        if not isinstance(item, dict):
            result.skipped.append({"path": norm, "method": "*",
                                   "reason": "Path item is not an object."})
            continue
        shared_params = item.get("parameters")
        for method in methods:
            op = item.get(method)
            if op is None:
                continue
            key = (method.upper(), norm)
            if key in seen:
                result.skipped.append({
                    "path": norm, "method": method.upper(),
                    "reason": "Duplicate operation (method + path already "
                              "declared in this specification)."})
                continue
            if not isinstance(op, dict):
                result.skipped.append({
                    "path": norm, "method": method.upper(),
                    "reason": "Operation is not an object."})
                continue
            if len(result.operations) >= MAX_OPERATIONS:
                result.errors.append(
                    f"Specification exceeds {MAX_OPERATIONS} operations.")
                return
            seen.add(key)
            operation = _build_operation(op, shared_params, method, norm,
                                         spec_format, root_security)
            result.operations.append(operation)

    result.paths_count = len({op.path for op in result.operations})
    result.methods = sorted({op.method for op in result.operations})
    all_tags: set[str] = set()
    for op in result.operations:
        all_tags.update(op.tags)
    result.tags = sorted(all_tags)


def _build_operation(op: dict, shared_params: Any, method: str, path: str,
                     spec_format: str, root_security: Any) -> Operation:
    # Merge path-level and operation-level parameters (operation wins on
    # the same name+in, per spec semantics).
    merged: list[Any] = []
    if isinstance(shared_params, list):
        merged.extend(shared_params)
    op_params = op.get("parameters")
    if isinstance(op_params, list):
        for param in op_params:
            if isinstance(param, dict) and isinstance(param.get("name"), str):
                merged = [p for p in merged if not (
                    isinstance(p, dict) and p.get("name") == param["name"]
                    and p.get("in") == param.get("in"))]
            merged.append(param)
    tags = [t[:64] for t in op.get("tags", [])
            if isinstance(t, str)][:32] if isinstance(op.get("tags"), list) else []
    operation_id = op.get("operationId")
    return Operation(
        method=method.upper(),
        path=path,
        operation_id=str(operation_id)[:255]
        if isinstance(operation_id, str) else None,
        summary=_trim(op.get("summary"), 500),
        description=_trim(op.get("description"), 4000),
        tags=tags,
        parameters=_extract_parameters(merged, spec_format),
        request_body=_extract_request_body(op, spec_format),
        responses=_extract_responses(op.get("responses"), spec_format),
        security=_extract_security(op, root_security),
        deprecated=bool(op.get("deprecated", False)),
    )


# ── Public entry point ──────────────────────────────────────────────────


def parse_specification(text: str) -> ParseResult:
    """Parse a specification document. Never raises for bad input."""
    doc, error = _load_document(text)
    if error is not None:
        return ParseResult(ok=False, errors=[error])

    spec_format, spec_version, error = _detect_version(doc)
    if error is not None:
        return ParseResult(ok=False, errors=[error])

    nesting_error = _check_nesting(doc)
    if nesting_error:
        return ParseResult(ok=False, errors=[nesting_error])

    warnings: list[str] = []
    doc = _resolve_refs(doc, doc, warnings, state={"resolutions": 0})

    info = doc.get("info") if isinstance(doc.get("info"), dict) else {}
    result = ParseResult(
        ok=True,
        warnings=warnings,
        spec_format=spec_format,
        spec_version=spec_version,
        title=_trim(info.get("title"), 255),
        version=_trim(info.get("version"), 64),
        security_schemes=_extract_security_schemes(doc, spec_format),
    )
    _walk_paths(doc, spec_format, result)

    if not result.operations and not result.errors:
        result.errors.append(
            "No valid operations found in the specification.")
    if result.errors:
        result.ok = False
    return result
