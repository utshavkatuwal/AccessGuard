"""Phase 4 unit tests: scope gate, credentials, policies, generation,
response comparison, classification, evidence masking.

Pure logic — no server, no outbound requests (DNS results are stubbed).
"""

from __future__ import annotations

import uuid

import pytest

from app.bac import analysis, classification, credentials, policies
from app.bac.generation import generate_cases
from app.bac.scope import ScopeGate, classify_ip
from app.core.config import Settings
from app.models.endpoint import Endpoint
from app.models.identity import TestIdentity
from app.models.ownership import ResourceOwnership
from app.models.policy import AuthorizationPolicy, AuthorizationPolicyRule

# ── Scope: address classification ────────────────────────────────────────


@pytest.mark.parametrize(
    "address,reason",
    [
        ("8.8.8.8", None),
        ("1.1.1.1", None),
        ("127.0.0.1", "loopback"),
        ("::1", "loopback"),
        ("10.1.2.3", "private"),
        ("172.16.0.1", "private"),
        ("192.168.1.1", "private"),
        ("169.254.169.254", "metadata"),
        ("100.100.100.200", "metadata"),
        ("169.254.1.1", "link_local"),
        ("fe80::1", "link_local"),
        ("224.0.0.1", "multicast"),
        ("0.0.0.0", "unspecified"),
        ("not-an-ip", "unparseable"),
    ],
)
def test_classify_ip(address, reason):
    assert classify_ip(address) == reason


def _settings(**overrides) -> Settings:
    base = {
        "credentials_encryption_key": "unit-test-key",
        "local_target_allowlist": "",
    }
    base.update(overrides)
    return Settings(_env_file=None, **base)


def _target(**overrides):
    from app.models.project import AuthorizedTarget

    fields = dict(
        project_id=uuid.uuid4(),
        target_name="t",
        base_url="https://app.example.test/api",
        target_scope="Strict Host",
        allowed_paths="",
        excluded_paths="",
        local_target_approved=False,
    )
    fields.update(overrides)
    return AuthorizedTarget(**fields)


def _gate(settings: Settings | None = None, **overrides) -> ScopeGate:
    """Build a gate; `local_target_allowlist` goes to settings, anything
    else goes to the target row."""
    target_keys = {
        "local_target_approved", "base_url", "allowed_paths",
        "excluded_paths", "target_scope", "project_id",
    }
    target_overrides = {k: v for k, v in overrides.items()
                        if k in target_keys}
    settings_overrides = {k: v for k, v in overrides.items()
                          if k not in target_keys}
    return ScopeGate(settings or _settings(**settings_overrides),
                     _target(**target_overrides))


# ── Scope: static checks ─────────────────────────────────────────────────


def test_static_rejects_non_http_schemes():
    gate = _gate()
    verdict = gate.check_static("ftp://app.example.test/api/x")
    assert verdict.blocked and verdict.code == "scheme_not_allowed"


def test_static_rejects_scheme_mismatch():
    gate = _gate()
    verdict = gate.check_static("http://app.example.test/api/x")
    assert verdict.blocked and verdict.code == "scheme_mismatch"


def test_static_rejects_foreign_host_and_port():
    gate = _gate()
    assert gate.check_static("https://evil.example.test/api/x").code == \
        "host_out_of_scope"
    assert gate.check_static("https://app.example.test:8443/api/x").code == \
        "port_out_of_scope"


def test_static_enforces_allowed_and_excluded_paths():
    gate = _gate(allowed_paths="/api\n/api/v2", excluded_paths="/api/admin")
    assert gate.check_static("https://app.example.test/api/users").allowed
    assert gate.check_static("https://app.example.test/api/v2/users").allowed
    assert gate.check_static("https://app.example.test/other").code == \
        "path_not_allowed"
    assert gate.check_static("https://app.example.test/api/admin/x").code == \
        "path_excluded"
    # Prefix matches whole segments only: /api does not allow /apix.
    assert gate.check_static("https://app.example.test/apix").code == \
        "path_not_allowed"


def test_static_strict_host_falls_back_to_base_path():
    gate = _gate(allowed_paths="")
    assert gate.check_static("https://app.example.test/api/users").allowed
    assert gate.check_static("https://app.example.test/other").code == \
        "path_not_allowed"


def test_check_base_skips_request_path_rules():
    """The base URL is the scope root, not a request: allowed/excluded
    patterns govern request paths (base + endpoint path)."""
    # Root base with /api allowed: every request lands under /api, so the
    # bare base must pass even though "/" itself is not an allowed path.
    gate = _gate(base_url="https://app.example.test/", allowed_paths="/api")
    assert gate.check_base().allowed
    # The requests themselves remain subject to the pattern.
    assert gate.check_static("https://app.example.test/api/users").allowed
    assert gate.check_static("https://app.example.test/other").code == \
        "path_not_allowed"


def test_check_base_rejects_unreachable_allowed_paths():
    # Requests would be built as https://…/other/<endpoint path>, which can
    # never satisfy the /api pattern — fail fast instead of at prep time.
    gate = _gate(base_url="https://app.example.test/other",
                 allowed_paths="/api")
    verdict = gate.check_base()
    assert verdict.blocked and verdict.code == "path_not_allowed"
    # A base at or above the pattern stays valid.
    assert _gate(base_url="https://app.example.test/api/v2",
                 allowed_paths="/api").check_base().allowed


def test_check_base_rejects_excluded_base_and_bad_structure():
    # An excluded base path would block every future request.
    gate = _gate(base_url="https://app.example.test/api",
                 excluded_paths="/api")
    assert gate.check_base().code == "path_excluded"
    # Scheme check still applies to the base (http/https allowlist).
    assert _gate(base_url="ftp://app.example.test/api").check_base().code == \
        "scheme_not_allowed"


# ── Scope: DNS + two-layer local exception ───────────────────────────────


def _stub_dns(monkeypatch, addresses: list[str] | str):
    import socket

    def fake_getaddrinfo(host, port, **kwargs):
        if isinstance(addresses, str):  # simulate failure
            raise socket.gaierror(addresses)
        return [(socket.AF_INET, socket.SOCK_STREAM, 6, "",
                 (addr, port)) for addr in addresses]

    monkeypatch.setattr(socket, "getaddrinfo", fake_getaddrinfo)


def test_public_address_allowed(monkeypatch):
    _stub_dns(monkeypatch, ["93.184.216.34"])
    verdict = _gate().check_connection("app.example.test", 443)
    assert verdict.allowed and verdict.pinned_ip == "93.184.216.34"


def test_private_address_rejected_without_exception(monkeypatch):
    _stub_dns(monkeypatch, ["10.0.0.5"])
    verdict = _gate().check_connection("internal.example.test", 443)
    assert verdict.blocked and verdict.code == "non_public_address"


def test_local_exception_requires_both_halves(monkeypatch):
    _stub_dns(monkeypatch, ["127.0.0.1"])
    # (a) operator allowlist only — per-target approval missing:
    gate = _gate(local_target_allowlist="127.0.0.1:9000",
                 local_target_approved=False)
    verdict = gate.check_connection("127.0.0.1", 9000)
    assert verdict.blocked
    assert "not flagged local_target_approved" in verdict.message

    # (b) per-target approval only — operator allowlist missing:
    gate = _gate(local_target_allowlist="", local_target_approved=True)
    verdict = gate.check_connection("127.0.0.1", 9000)
    assert verdict.blocked
    assert "LOCAL_TARGET_ALLOWLIST" in verdict.message

    # (c) allowlist entry with a DIFFERENT port does not count:
    gate = _gate(local_target_allowlist="127.0.0.1:9999",
                 local_target_approved=True)
    assert gate.check_connection("127.0.0.1", 9000).blocked

    # (d) both halves present → allowed:
    gate = _gate(local_target_allowlist="127.0.0.1:9000",
                 local_target_approved=True)
    verdict = gate.check_connection("127.0.0.1", 9000)
    assert verdict.allowed and verdict.pinned_ip == "127.0.0.1"


def test_dns_failure_is_rejected(monkeypatch):
    _stub_dns(monkeypatch, "name or service not known")
    verdict = _gate().check_connection("nope.example.test", 443)
    assert verdict.blocked and verdict.code == "dns_resolution_failed"


def test_check_url_combines_static_and_dynamic(monkeypatch):
    _stub_dns(monkeypatch, ["10.0.0.5"])
    gate = _gate()
    # Right host, wrong address class → blocked by layer 2.
    assert gate.check_url("https://app.example.test/api/x").code == \
        "non_public_address"
    # Wrong host → blocked by layer 1 before DNS matters.
    assert gate.check_url("https://evil.test/api/x").code == \
        "host_out_of_scope"


# ── Credentials ──────────────────────────────────────────────────────────


def test_credential_roundtrip():
    settings = _settings()
    token = "super-secret-token-value"
    encrypted = credentials.encrypt_payload(settings, {"token": token})
    assert token not in encrypted
    assert credentials.decrypt_payload(settings, encrypted) == {"token": token}


def test_ciphertext_never_contains_plaintext():
    settings = _settings()
    a = credentials.encrypt_payload(settings, {"token": "x" * 40})
    b = credentials.encrypt_payload(settings, {"token": "x" * 40})
    assert "x" * 40 not in a and "x" * 40 not in b
    # Fernet uses a fresh IV per call, so ciphertexts differ, but both
    # decrypt to the same payload.
    assert a != b
    assert credentials.decrypt_payload(settings, a) == \
        credentials.decrypt_payload(settings, b)


def test_missing_key_refuses_encryption():
    settings = Settings(_env_file=None, credentials_encryption_key="")
    with pytest.raises(credentials.CredentialEncryptionUnavailable):
        credentials.encrypt_payload(settings, {"token": "x"})


def test_wrong_key_cannot_decrypt():
    stored = credentials.encrypt_payload(_settings(), {"token": "x"})
    other = _settings(credentials_encryption_key="a-completely-other-key")
    with pytest.raises(credentials.CredentialDecryptionError):
        credentials.decrypt_payload(other, stored)


def test_build_auth_material_shapes():
    headers, note = credentials.build_auth_material(
        "bearer", {"token": "abc"})
    assert headers == {"Authorization": "Bearer abc"} and note == "bearer"

    headers, _ = credentials.build_auth_material(
        "basic", {"username": "u", "password": "p"})
    assert headers["Authorization"].startswith("Basic ")

    headers, _ = credentials.build_auth_material(
        "cookie", {"name": "sid", "value": "v"})
    assert headers == {"Cookie": "sid=v"}

    headers, _ = credentials.build_auth_material(
        "custom_header", {"name": "X-Key", "value": "v"})
    assert headers == {"X-Key": "v"}


def test_mask_display_never_shows_full_secret():
    hint = credentials.mask_display("bearer", {"token": "abcdefghijklmnop"})
    assert "abcdefghijklmnop" not in hint
    hint = credentials.mask_display(
        "basic", {"username": "alice", "password": "pw"})
    assert "pw" not in hint


def test_redact_headers_hides_secrets():
    redacted = credentials.redact_headers({
        "Authorization": "Bearer secret",
        "Cookie": "sid=1",
        "X-Api-Key": "k",
        "Accept": "application/json",
    })
    assert redacted["Authorization"] == "[REDACTED]"
    assert redacted["Cookie"] == "[REDACTED]"
    assert redacted["X-Api-Key"] == "[REDACTED]"
    assert redacted["Accept"] == "application/json"


def test_execution_redact_matches():
    from app.bac.execution import redact_request_headers

    out = redact_request_headers({"authorization": "Bearer s", "X-Trace": "1"})
    assert out == {"authorization": "[REDACTED]", "X-Trace": "1"}


# ── Policies ─────────────────────────────────────────────────────────────


def _endpoint(method="GET", path="/users/{user_id}", eid=None) -> Endpoint:
    return Endpoint(
        id=eid or uuid.uuid4(), project_id=uuid.uuid4(),
        method=method, path=path,
    )


def _identity(role_id=None, iid=None) -> TestIdentity:
    return TestIdentity(
        id=iid or uuid.uuid4(), project_id=uuid.uuid4(),
        name="n", email="n@example.test", subject_identifier="sub",
        role_id=role_id,
    )


def test_ownership_default_allows_owner_denies_others():
    endpoint = _endpoint()
    owner = _identity()
    peer = _identity()
    result = policies.expected_object_access(
        [], endpoint, owner, owner, "user")
    assert result.expected == "allow" and result.source == "ownership_default"
    result = policies.expected_object_access(
        [], endpoint, peer, owner, "user")
    assert result.expected == "deny" and result.source == "ownership_default"


def test_object_access_rule_grants_cross_owner_allow():
    endpoint = _endpoint()
    owner = _identity()
    admin_role = uuid.uuid4()
    admin = _identity(role_id=admin_role)
    rule = AuthorizationPolicyRule(
        id=uuid.uuid4(), policy_id=uuid.uuid4(), rule_kind="object_access",
        subject_type="role", subject_id=admin_role, effect="allow",
        resource_class="", priority=10,
    )
    policy = AuthorizationPolicy(
        id=uuid.uuid4(), project_id=uuid.uuid4(), name="p", rules=[rule],
    )
    result = policies.expected_object_access(
        [policy], endpoint, admin, owner, "user")
    assert result.expected == "allow" and result.source == "object_access"
    # A different (non-matching) subject still gets the deny default.
    result = policies.expected_object_access(
        [policy], endpoint, _identity(), owner, "user")
    assert result.expected == "deny"


def test_object_access_rule_scoped_to_resource_class():
    endpoint = _endpoint()
    owner = _identity()
    other = _identity()
    role = uuid.uuid4()
    rule = AuthorizationPolicyRule(
        id=uuid.uuid4(), policy_id=uuid.uuid4(), rule_kind="object_access",
        subject_type="role", subject_id=role, effect="allow",
        resource_class="order", priority=10,
    )
    policy = AuthorizationPolicy(
        id=uuid.uuid4(), project_id=uuid.uuid4(), name="p", rules=[rule],
    )
    # resource_class mismatch → rule does not apply → default deny.
    result = policies.expected_object_access(
        [policy], endpoint, _identity(role_id=role), owner, "user")
    assert result.expected == "deny"


def test_function_access_role_gate():
    endpoint = _endpoint(method="GET", path="/admin/stats")
    admin_role = uuid.uuid4()
    member_role = uuid.uuid4()
    rule = AuthorizationPolicyRule(
        id=uuid.uuid4(), policy_id=uuid.uuid4(), rule_kind="function_access",
        subject_type="any", required_role_id=admin_role,
        method="GET", path_pattern="/admin/stats", priority=5,
    )
    policy = AuthorizationPolicy(
        id=uuid.uuid4(), project_id=uuid.uuid4(), name="p", rules=[rule],
    )
    admin = _identity(role_id=admin_role)
    member = _identity(role_id=member_role)
    assert policies.expected_function_access(
        [policy], endpoint, admin).expected == "allow"
    assert policies.expected_function_access(
        [policy], endpoint, member).expected == "deny"
    # Anonymous is always expected to be rejected.
    assert policies.expected_function_access(
        [policy], endpoint, None).expected == "deny"


def test_required_role_endpoints_finds_gated_operations():
    endpoint = _endpoint(method="GET", path="/admin/stats")
    other = _endpoint(method="GET", path="/public")
    admin_role = uuid.uuid4()
    rule = AuthorizationPolicyRule(
        id=uuid.uuid4(), policy_id=uuid.uuid4(), rule_kind="function_access",
        subject_type="any", required_role_id=admin_role,
        method="GET", path_pattern="/admin/*", priority=5,
    )
    policy = AuthorizationPolicy(
        id=uuid.uuid4(), project_id=uuid.uuid4(), name="p", rules=[rule],
    )
    gated = policies.required_role_endpoints([policy], [endpoint, other])
    assert [e.id for e, _ in gated] == [endpoint.id]


def test_rule_endpoint_id_scoping():
    endpoint_a = _endpoint(path="/a")
    endpoint_b = _endpoint(path="/b")
    rule = AuthorizationPolicyRule(
        id=uuid.uuid4(), policy_id=uuid.uuid4(), rule_kind="object_access",
        subject_type="any", effect="deny",
        endpoint_ids=[str(endpoint_a.id)], priority=1,
    )
    policy = AuthorizationPolicy(
        id=uuid.uuid4(), project_id=uuid.uuid4(), name="p", rules=[rule],
    )
    owner, peer = _identity(), _identity()
    assert policies.expected_object_access(
        [policy], endpoint_a, peer, owner, "u").source == "object_access"
    assert policies.expected_object_access(
        [policy], endpoint_b, peer, owner, "u").source == "ownership_default"


# ── Generation ───────────────────────────────────────────────────────────


def _ident_with_cred(role_id=None) -> TestIdentity:
    from app.models.credential import TestIdentityCredential

    ident = _identity(role_id=role_id)
    ident.credential = TestIdentityCredential(
        identity_id=ident.id, auth_type="bearer",
        encrypted_payload="ciphertext",
    )
    return ident


def test_generation_never_emits_delete():
    delete_ep = _endpoint(method="DELETE", path="/users/{user_id}")
    owner = _ident_with_cred()
    ownership = ResourceOwnership(
        id=uuid.uuid4(), project_id=delete_ep.project_id,
        resource_class="user", resource_identifier="2",
        owner_identity_id=owner.id, parameter_name="user_id",
        allow_modification=True,
    )
    cases = generate_cases(
        run_id=uuid.uuid4(), endpoints=[delete_ep],
        identities=[owner, _ident_with_cred()],
        ownerships=[ownership], policies=[],
        selected_identity_ids=[], endpoint_ids=[],
        modification_testing=True,
    )
    assert cases == []
    assert all(c.method != "DELETE" for c in cases)


def test_generation_creates_control_and_probes():
    get_ep = _endpoint(method="GET", path="/users/{user_id}")
    shared_role = uuid.uuid4()
    owner = _ident_with_cred(role_id=shared_role)
    peer = _ident_with_cred(role_id=shared_role)
    ownership = ResourceOwnership(
        id=uuid.uuid4(), project_id=get_ep.project_id,
        resource_class="user", resource_identifier="42",
        owner_identity_id=owner.id, parameter_name="user_id",
    )
    cases = generate_cases(
        run_id=uuid.uuid4(), endpoints=[get_ep],
        identities=[owner, peer], ownerships=[ownership], policies=[],
        selected_identity_ids=[], endpoint_ids=[],
    )
    controls = [c for c in cases if c.control]
    probes = [c for c in cases if not c.control]
    assert len(controls) == 1
    assert controls[0].expected == "allow"
    assert controls[0].path == "/users/42"
    assert len(probes) >= 1
    assert all(p.expected == "deny" for p in probes)
    assert all(p.path == "/users/42" for p in probes)
    # Same-role peer also produces a horizontal case.
    assert any(p.case_type == "horizontal" for p in probes)


def test_generation_skips_unbound_path_parameters():
    ep = _endpoint(method="GET", path="/users/{user_id}")
    ident = _ident_with_cred()
    cases = generate_cases(
        run_id=uuid.uuid4(), endpoints=[ep], identities=[ident],
        ownerships=[], policies=[], selected_identity_ids=[],
        endpoint_ids=[],
    )
    # No ownership record → no concrete URL → no cases at all.
    assert cases == []


def test_generation_modification_requires_opt_in_and_flag():
    put_ep = _endpoint(method="PUT", path="/users/{user_id}")
    shared_role = uuid.uuid4()
    owner = _ident_with_cred(role_id=shared_role)
    peer = _ident_with_cred(role_id=shared_role)
    ownership = ResourceOwnership(
        id=uuid.uuid4(), project_id=put_ep.project_id,
        resource_class="user", resource_identifier="7",
        owner_identity_id=owner.id, parameter_name="user_id",
        allow_modification=False,
    )
    kwargs = dict(
        run_id=uuid.uuid4(), endpoints=[put_ep], identities=[owner, peer],
        ownerships=[ownership], policies=[], selected_identity_ids=[],
        endpoint_ids=[],
    )
    # allow_modification False → no modification cases even with the flag.
    cases = generate_cases(modification_testing=True, **kwargs)
    assert not any(c.case_type == "modification" for c in cases)
    # Flag off → none either.
    cases = generate_cases(modification_testing=False, **kwargs)
    assert not any(c.case_type == "modification" for c in cases)
    # Both on → generated (plus object-level PUT probe + control).
    ownership.allow_modification = True
    cases = generate_cases(modification_testing=True, **kwargs)
    assert any(c.case_type == "modification" for c in cases)


def test_generation_missing_auth_only_where_required():
    public_ep = _endpoint(method="GET", path="/public/health")
    secure_ep = _endpoint(method="GET", path="/me")
    secure_ep.security = {"required": ["bearerAuth"]}
    ident = _ident_with_cred()
    cases = generate_cases(
        run_id=uuid.uuid4(), endpoints=[public_ep, secure_ep],
        identities=[ident], ownerships=[], policies=[],
        selected_identity_ids=[], endpoint_ids=[],
    )
    by_endpoint = {}
    for case in cases:
        by_endpoint.setdefault(case.endpoint_id, []).append(case)
    assert public_ep.id not in by_endpoint
    secure_cases = by_endpoint[secure_ep.id]
    assert len(secure_cases) == 2
    assert sum(1 for c in secure_cases if c.control) == 1
    anonymous = next(c for c in secure_cases if not c.control)
    assert anonymous.subject_identity_id is None
    assert anonymous.expected == "deny"


def test_generation_vertical_needs_both_sides():
    ep = _endpoint(method="GET", path="/admin/stats")
    admin_role = uuid.uuid4()
    member_role = uuid.uuid4()
    admin = _ident_with_cred(role_id=admin_role)
    member = _ident_with_cred(role_id=member_role)
    rule = AuthorizationPolicyRule(
        id=uuid.uuid4(), policy_id=uuid.uuid4(), rule_kind="function_access",
        subject_type="any", required_role_id=admin_role,
        method="GET", path_pattern="/admin/stats", priority=5,
    )
    policy = AuthorizationPolicy(
        id=uuid.uuid4(), project_id=uuid.uuid4(), name="p", rules=[rule],
    )
    cases = generate_cases(
        run_id=uuid.uuid4(), endpoints=[ep], identities=[admin, member],
        ownerships=[], policies=[policy], selected_identity_ids=[],
        endpoint_ids=[],
    )
    verticals = [c for c in cases if c.case_type == "vertical"]
    assert len(verticals) == 2  # member probe + admin control
    assert sum(1 for c in verticals if c.control) == 1

    # Only privileged identities selected → no probe → no cases.
    cases = generate_cases(
        run_id=uuid.uuid4(), endpoints=[ep], identities=[admin],
        ownerships=[], policies=[policy], selected_identity_ids=[],
        endpoint_ids=[],
    )
    assert not any(c.case_type == "vertical" for c in cases)


def test_generation_honors_policy_expectation_for_cross_owner():
    get_ep = _endpoint(method="GET", path="/users/{user_id}")
    owner = _ident_with_cred()
    admin_role = uuid.uuid4()
    admin = _ident_with_cred(role_id=admin_role)
    ownership = ResourceOwnership(
        id=uuid.uuid4(), project_id=get_ep.project_id,
        resource_class="user", resource_identifier="9",
        owner_identity_id=owner.id, parameter_name="user_id",
    )
    rule = AuthorizationPolicyRule(
        id=uuid.uuid4(), policy_id=uuid.uuid4(), rule_kind="object_access",
        subject_type="role", subject_id=admin_role, effect="allow",
        resource_class="", priority=10,
    )
    policy = AuthorizationPolicy(
        id=uuid.uuid4(), project_id=uuid.uuid4(), name="p", rules=[rule],
    )
    cases = generate_cases(
        run_id=uuid.uuid4(), endpoints=[get_ep], identities=[owner, admin],
        ownerships=[ownership], policies=[policy],
        selected_identity_ids=[], endpoint_ids=[],
    )
    admin_probes = [
        c for c in cases if not c.control and c.subject_identity_id == admin.id
        and c.case_type == "object_level"
    ]
    assert admin_probes and all(p.expected == "allow" for p in admin_probes)


# ── Analysis (response comparison) ───────────────────────────────────────


def test_status_classification_mapping():
    assert analysis.status_classifies_access(200) == "success"
    assert analysis.status_classifies_access(204) == "success"
    assert analysis.status_classifies_access(401) == "denied"
    assert analysis.status_classifies_access(403) == "denied"
    assert analysis.status_classifies_access(404) == "hidden"
    assert analysis.status_classifies_access(410) == "hidden"
    assert analysis.status_classifies_access(302) == "redirect"
    assert analysis.status_classifies_access(400) == "client_error"
    assert analysis.status_classifies_access(422) == "client_error"
    assert analysis.status_classifies_access(500) == "error"
    assert analysis.status_classifies_access(None) == "error"


def test_sensitive_field_detection():
    body = '{"id": 2, "email": "bob@x.test", "ssn": "444", "name": "bob"}'
    exposed = analysis.sensitive_fields_exposed(body)
    assert "email" in exposed and "ssn" in exposed
    assert "name" not in exposed
    assert analysis.sensitive_fields_exposed("not json") == []


def test_body_references_exact_identifier():
    body = '{"user_id": "usr_1041", "name": "bob"}'
    assert analysis.body_references(body, "usr_1041")
    assert not analysis.body_references(body, "usr_9999")


def test_compare_detects_identity_match_and_similarity():
    from app.bac.execution import ExecutionResult

    control = ExecutionResult(
        ok=True, status=200,
        body_excerpt='{"id": 2, "email": "bob@x.test", "ssn": "444"}',
    )
    probe = ExecutionResult(
        ok=True, status=200,
        body_excerpt='{"id": 2, "email": "bob@x.test", "ssn": "444"}',
    )
    comparison = analysis.compare(
        probe=probe, control=control, expected="deny",
        resource_identifier="2", owner_subject="bob",
    )
    assert comparison["probe_access_signal"] == "success"
    assert comparison["resource_identity_matched"] is True
    assert comparison["sensitive_fields"]
    assert comparison["similarity_to_control"] >= 0.9
    assert comparison["status_match"] is False  # deny expected, success got


def test_state_change_evidence_json_equality():
    from app.bac.execution import ExecutionResult

    before = ExecutionResult(ok=True, status=200,
                             body_excerpt='{"profile_edits": 0}')
    after = ExecutionResult(ok=True, status=200,
                            body_excerpt='{"profile_edits": 1}')
    evidence = analysis.state_change_evidence(before, after)
    assert evidence["state_changed"] is True
    same = analysis.state_change_evidence(before, before)
    assert same["state_changed"] is False


# ── Classification ───────────────────────────────────────────────────────


def _comparison(status=200, signal="success", identity=False,
                sensitive=None, similarity=None, ok=True, error_code="",
                state_changed=None, scope=""):
    comp = {
        "expected": "deny",
        "probe_status": status,
        "probe_access_signal": signal,
        "status_match": False,
        "resource_identity_matched": identity,
        "sensitive_fields": sensitive or [],
        "similarity_to_control": similarity,
        "control_status": 200,
        "control_available": True,
        "redirect_observed": signal == "redirect",
        "probe_error_code": error_code,
        "execution_ok": ok,
    }
    if state_changed is not None:
        comp["state_changed"] = state_changed
    if scope:
        comp["scope_blocked"] = scope
    return comp


def test_failed_control_forces_inconclusive():
    result = classification.classify_probe(
        case_type="object_level", expected="deny",
        comparison=_comparison(identity=True), control_passed=False,
    )
    assert result.outcome == "inconclusive"
    assert not result.create_finding


def test_denied_when_target_rejects():
    result = classification.classify_probe(
        case_type="object_level", expected="deny",
        comparison=_comparison(status=403, signal="denied"),
        control_passed=True,
    )
    assert result.outcome == "denied" and not result.create_finding


def test_hidden_resource_counts_as_denial():
    result = classification.classify_probe(
        case_type="object_level", expected="deny",
        comparison=_comparison(status=404, signal="hidden"),
        control_passed=True,
    )
    assert result.outcome == "denied"


def test_allowed_when_expectation_is_allow():
    result = classification.classify_probe(
        case_type="object_level", expected="allow",
        comparison=_comparison(status=200, signal="success"),
        control_passed=None,
    )
    assert result.outcome == "allowed" and not result.create_finding


def test_allow_expectation_failure_is_inconclusive():
    result = classification.classify_probe(
        case_type="vertical", expected="allow",
        comparison=_comparison(status=403, signal="denied"),
        control_passed=None,
    )
    assert result.outcome == "inconclusive"


def test_status_alone_is_only_potential():
    result = classification.classify_probe(
        case_type="object_level", expected="deny",
        comparison=_comparison(status=200, signal="success"),
        control_passed=True, method="GET", path="/users/2",
    )
    assert result.outcome == "potential_weakness"
    assert not result.create_finding
    assert result.severity is None


def test_confirmed_requires_evidence_beyond_status():
    result = classification.classify_probe(
        case_type="object_level", expected="deny",
        comparison=_comparison(status=200, signal="success", identity=True),
        control_passed=True, method="GET", path="/users/2",
    )
    assert result.outcome == "confirmed_violation"
    assert result.create_finding
    assert result.severity == "high"
    assert result.finding_type == "bola_idor"
    assert "/users/2" in result.title


def test_confirmed_via_state_change_is_critical():
    result = classification.classify_probe(
        case_type="modification", expected="deny",
        comparison=_comparison(status=200, signal="success",
                               state_changed=True),
        control_passed=True, method="PUT", path="/users/2",
    )
    assert result.outcome == "confirmed_violation"
    assert result.severity == "critical"
    assert result.finding_type == "modification"


def test_confirmed_via_high_similarity():
    result = classification.classify_probe(
        case_type="horizontal", expected="deny",
        comparison=_comparison(status=200, signal="success",
                               similarity=0.97),
        control_passed=True, method="GET", path="/users/2",
    )
    assert result.outcome == "confirmed_violation"
    assert result.finding_type == "horizontal_escalation"


def test_scope_block_is_inconclusive_not_a_finding():
    result = classification.classify_probe(
        case_type="object_level", expected="deny",
        comparison=_comparison(status=403, signal="denied", ok=False,
                               error_code="scope_blocked",
                               scope="non_public_address"),
        control_passed=True,
    )
    assert result.outcome == "inconclusive"
    assert not result.create_finding


def test_timeout_is_execution_error():
    result = classification.classify_probe(
        case_type="object_level", expected="deny",
        comparison=_comparison(ok=False, error_code="timeout", signal="error"),
        control_passed=True,
    )
    assert result.outcome == "execution_error"


def test_redirect_is_inconclusive_never_followed():
    result = classification.classify_probe(
        case_type="missing_auth", expected="deny",
        comparison=_comparison(status=302, signal="redirect"),
        control_passed=True,
    )
    assert result.outcome == "inconclusive"


def test_server_error_is_inconclusive():
    result = classification.classify_probe(
        case_type="object_level", expected="deny",
        comparison=_comparison(status=500, signal="error"),
        control_passed=True,
    )
    assert result.outcome == "inconclusive"


def test_client_error_is_inconclusive():
    # 400/422 say nothing about authorization either way.
    result = classification.classify_probe(
        case_type="object_level", expected="deny",
        comparison=_comparison(status=422, signal="client_error"),
        control_passed=True,
    )
    assert result.outcome == "inconclusive"


# ── Evidence masking ─────────────────────────────────────────────────────


def test_mask_identifier():
    from app.bac.evidence import mask_identifier

    assert mask_identifier("") == ""
    assert mask_identifier("usr_1041") == "usr_…1041"
    assert mask_identifier("1234567890") == "1234…7890"
    masked = mask_identifier("444-55-6666")
    assert "444-55-6666" not in masked


def test_excerpt_cap():
    from app.bac.evidence import excerpt

    text = "x" * 10_000
    out = excerpt(text, limit=100)
    assert len(out) < 200 and out.endswith("…[truncated]")
