"""Centralized scope enforcement — every outbound request passes here.

Two layers must both agree before any packet leaves the process:

1. Static checks: scheme allowlist, host/port/path scope against the
   AuthorizedTarget the project owner configured, path allow/exclude
   prefixes.
2. Dynamic checks: DNS resolution + address classification. Loopback,
   private, link-local, multicast, reserved and metadata addresses are
   rejected unless the local-target exception applies — and that exception
   itself has two halves that must BOTH hold:
     a) the operator's LOCAL_TARGET_ALLOWLIST env contains the exact
        "host:port" of the target, AND
     b) the target row carries local_target_approved=true (explicit,
        audited per-target user approval).
   A global "allow private networks" switch does not exist by design.

The gate is re-run inside the HTTP transport immediately before each
connection (see ScopedTransport in execution.py), so a DNS answer that
changes between preparation and connection is re-classified at connect
time. Redirects are never followed; a 3xx is recorded as evidence.
"""

from __future__ import annotations

import ipaddress
import socket
from dataclasses import dataclass, field
from urllib.parse import urlsplit

from app.core.config import Settings
from app.models.project import AuthorizedTarget

# Rejected unless the two-layer local-target exception applies.
NON_PUBLIC_REASONS = (
    "loopback",
    "private",
    "link_local",
    "metadata",
    "multicast",
    "reserved",
    "unspecified",
)

# Cloud metadata endpoints (explicitly named for clear audit messages).
METADATA_ADDRESSES = {"169.254.169.254", "fd00:ec2::254", "100.100.100.200"}


@dataclass
class ScopeVerdict:
    allowed: bool
    code: str = ""
    message: str = ""
    resolved_ips: list[str] = field(default_factory=list)
    # First acceptable address; the transport connects to it directly so
    # the DNS answer used for classification is the one actually dialled.
    pinned_ip: str = ""

    @property
    def blocked(self) -> bool:
        return not self.allowed


def classify_ip(address: str) -> str | None:
    """Return a rejection reason for an IP, or None when it is public."""
    try:
        ip = ipaddress.ip_address(address)
    except ValueError:
        return "unparseable"
    if address in METADATA_ADDRESSES:
        return "metadata"
    if ip.is_unspecified:
        return "unspecified"
    if ip.is_loopback:
        return "loopback"
    if ip.is_link_local:
        return "link_local"
    if ip.is_multicast:
        return "multicast"
    if ip.is_reserved:
        return "reserved"
    if ip.is_private:
        return "private"
    if not ip.is_global:
        return "non_global"
    return None


def _split_lines(raw: str) -> list[str]:
    return [ln.strip() for ln in (raw or "").splitlines() if ln.strip()]


def _path_matches(path: str, prefix: str) -> bool:
    """Prefix match on whole path segments: /api matches /api/x, not /apix."""
    prefix = prefix.rstrip("/") or "/"
    if prefix == "/":
        return True
    return path == prefix or path.startswith(prefix + "/")


class ScopeGate:
    """Validates URLs for one AuthorizedTarget. Stateless besides settings."""

    def __init__(self, settings: Settings, target: AuthorizedTarget) -> None:
        self.settings = settings
        self.target = target
        base = urlsplit(target.base_url)
        self.base_scheme = (base.scheme or "").lower()
        self.base_host = (base.hostname or "").lower()
        self.base_port = base.port or (443 if base.scheme == "https" else 80)
        self.base_path = (base.path or "/").rstrip("/") or ""
        self.scope_mode = target.target_scope or "Strict Host"
        self.allowed_paths = _split_lines(target.allowed_paths)
        self.excluded_paths = _split_lines(target.excluded_paths)

    # ── Layer 1: static scope ─────────────────────────────────────────

    def _check_static(self, url: str, *, apply_path_rules: bool) -> ScopeVerdict:
        parts = urlsplit(url)
        scheme = (parts.scheme or "").lower()
        if scheme not in ("http", "https"):
            return ScopeVerdict(
                False, "scheme_not_allowed",
                f"Scheme '{scheme or '(none)'}' is not allowed; only http/https.",
            )
        if scheme != self.base_scheme:
            return ScopeVerdict(
                False, "scheme_mismatch",
                f"Scheme '{scheme}' does not match the authorized target "
                f"({self.base_scheme}).",
            )
        host = (parts.hostname or "").lower()
        if not host:
            return ScopeVerdict(False, "missing_host", "URL has no host.")
        if host != self.base_host:
            return ScopeVerdict(
                False, "host_out_of_scope",
                f"Host '{host}' is outside the authorized target host "
                f"'{self.base_host}'.",
            )
        port = parts.port or (443 if scheme == "https" else 80)
        if port != self.base_port:
            return ScopeVerdict(
                False, "port_out_of_scope",
                f"Port {port} is outside the authorized target port "
                f"{self.base_port}.",
            )
        if not apply_path_rules:
            return ScopeVerdict(True)
        path = parts.path or "/"
        for prefix in self.excluded_paths:
            if _path_matches(path, prefix):
                return ScopeVerdict(
                    False, "path_excluded",
                    f"Path matches excluded pattern '{prefix}'.",
                )
        if self.allowed_paths:
            if not any(_path_matches(path, p) for p in self.allowed_paths):
                return ScopeVerdict(
                    False, "path_not_allowed",
                    "Path is outside the allowed path patterns.",
                )
        elif self.scope_mode == "Strict Host" and self.base_path:
            if not _path_matches(path, self.base_path):
                return ScopeVerdict(
                    False, "path_not_allowed",
                    f"Path is outside the target base path '{self.base_path}'.",
                )
        return ScopeVerdict(True)

    def check_static(self, url: str) -> ScopeVerdict:
        """Static validation of a request URL (scheme/host/port/paths)."""
        return self._check_static(url, apply_path_rules=True)

    def check_base(self) -> ScopeVerdict:
        """Static validation of the target base URL itself.

        The base URL is the scope root, not a request: allowed/excluded
        path patterns govern request paths (base + endpoint path), so the
        bare base is not subject to them. It must still be structurally
        sound (scheme/host/port), must not sit inside an excluded pattern
        (every request would be blocked), and must be positioned so at
        least one allowed pattern is reachable.
        """
        verdict = self._check_static(self.target.base_url,
                                     apply_path_rules=False)
        if verdict.blocked:
            return verdict
        base = self.base_path or "/"
        for prefix in self.excluded_paths:
            if _path_matches(base, prefix):
                return ScopeVerdict(
                    False, "path_excluded",
                    f"Target base path matches excluded pattern '{prefix}' "
                    "— every request would be blocked.",
                )
        if self.allowed_paths and not any(
            _path_matches(base, p) or _path_matches(p, base)
            for p in self.allowed_paths
        ):
            return ScopeVerdict(
                False, "path_not_allowed",
                f"Allowed path patterns are not reachable from the target "
                f"base path '{self.base_path}'.",
            )
        return ScopeVerdict(True)

    # ── Layer 2: DNS + address classification ────────────────────────

    def _resolve(self, host: str, port: int) -> tuple[list[str], str | None]:
        try:
            infos = socket.getaddrinfo(
                host, port, type=socket.SOCK_STREAM
            )
        except socket.gaierror as exc:
            return [], f"dns_resolution_failed: {exc}"
        seen: list[str] = []
        for info in infos:
            addr = info[4][0]
            if addr not in seen:
                seen.append(addr)
        if not seen:
            return [], "dns_resolution_failed: no addresses"
        return seen, None

    def _local_exception_applies(self, host: str, port: int) -> bool:
        """Operator allowlist entry AND per-target approval — both required."""
        key = f"{host}:{port}".lower()
        allowlisted = key in self.settings.local_target_allowlist_entries
        approved = bool(self.target.local_target_approved)
        return allowlisted and approved

    def check_connection(self, host: str, port: int) -> ScopeVerdict:
        """Resolve + classify. Rejection unless the two-layer exception holds."""
        addresses, error = self._resolve(host, port)
        if error:
            return ScopeVerdict(False, "dns_resolution_failed", error)
        reasons = {a: classify_ip(a) for a in addresses}
        offenders = {a: r for a, r in reasons.items() if r is not None}
        if not offenders:
            return ScopeVerdict(True, resolved_ips=addresses,
                               pinned_ip=addresses[0])
        if not self._local_exception_applies(host, port):
            detail = ", ".join(
                f"{a} ({r})" for a, r in sorted(offenders.items())
            )
            hint = ""
            if self.settings.local_target_allowlist_entries and not \
                    self.target.local_target_approved:
                hint = (" The operator allowlisted this host:port, but the "
                        "target is not flagged local_target_approved.")
            elif not self.settings.local_target_allowlist_entries:
                hint = (" Local/private addresses require the exact host:port "
                        "in LOCAL_TARGET_ALLOWLIST and explicit per-target "
                        "approval.")
            return ScopeVerdict(
                False, "non_public_address",
                f"Resolved to non-public address(es): {detail}.{hint}",
                resolved_ips=addresses,
            )
        # Approved local target: pin the first address that the exception
        # covers (all of them are loopback/private by definition here).
        return ScopeVerdict(True, resolved_ips=addresses,
                            pinned_ip=addresses[0])

    # ── Combined check (used at prep time and inside the transport) ──

    def check_url(self, url: str) -> ScopeVerdict:
        static = self.check_static(url)
        if static.blocked:
            return static
        parts = urlsplit(url)
        host = (parts.hostname or "").lower()
        port = parts.port or (443 if parts.scheme == "https" else 80)
        dynamic = self.check_connection(host, port)
        if dynamic.blocked:
            return dynamic
        dynamic.pinned_ip = dynamic.pinned_ip or host
        return dynamic
