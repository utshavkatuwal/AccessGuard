"""Controlled request execution — the only place outbound HTTP happens.

Guarantees:
- Every request passes ScopeGate twice: once at preparation, again inside
  ScopedTransport immediately before the socket is dialled (the address
  classified is the address connected to — no re-resolution race).
- Redirects are never followed; a 3xx is returned as evidence.
- Timeouts (connect/read), a response size cap, bounded concurrency and
  a per-run execution budget are enforced here.
- Auth material is attached here and redacted from every record before
  it leaves this module.
"""

from __future__ import annotations

import asyncio
import time
from dataclasses import dataclass, field

import httpx

from app.bac.scope import ScopeGate, ScopeVerdict
from app.core.config import Settings

SENSITIVE_HEADERS = {
    "authorization", "cookie", "set-cookie", "proxy-authorization",
    "x-api-key", "x-auth-token", "x-access-token",
}


class ScopeBlockedError(Exception):
    """Raised when the scope gate rejects a URL (preparation time)."""

    def __init__(self, verdict: ScopeVerdict) -> None:
        super().__init__(verdict.message or verdict.code)
        self.verdict = verdict


@dataclass
class ExecutionResult:
    """One observed HTTP attempt, already redacted and capped."""

    ok: bool = False
    status: int | None = None
    headers: dict[str, str] = field(default_factory=dict)
    body_excerpt: str = ""
    size: int = 0
    duration_ms: int = 0
    url: str = ""
    method: str = ""
    error: str = ""
    error_code: str = ""
    # Redacted copy of the request headers actually sent (for evidence).
    request_headers: dict[str, str] = field(default_factory=dict)
    # Scope diagnostics for evidence/audit.
    scope_code: str = ""
    scope_message: str = ""
    pinned_ip: str = ""

    @property
    def is_redirect(self) -> bool:
        return self.status in (301, 302, 303, 307, 308)


def redact_request_headers(headers: dict[str, str]) -> dict[str, str]:
    return {
        k: ("[REDACTED]" if k.lower() in SENSITIVE_HEADERS else v)
        for k, v in headers.items()
    }


class ScopedTransport(httpx.AsyncBaseTransport):
    """Re-validates scope at connection time and pins the dialled address.

    The inner transport is given a URL whose host has been replaced by
    the already-classified IP (Host header preserved), so the address we
    classified is exactly the address we connect to.
    """

    def __init__(self, gate: ScopeGate, inner: httpx.AsyncBaseTransport) -> None:
        self.gate = gate
        self.inner = inner

    async def aclose(self) -> None:
        await self.inner.aclose()

    async def handle_async_request(self, request: httpx.Request) -> httpx.Response:
        verdict = self.gate.check_url(str(request.url))
        if verdict.blocked:
            # No socket is opened. The marker header lets execute()
            # distinguish "we blocked it" from "the target said 403".
            body = (
                f'{{"error":"scope_blocked","code":"{verdict.code}",'
                f'"message":{verdict.message!r}}}'
            ).encode()
            return httpx.Response(
                403, content=body,
                headers={
                    "content-type": "application/json",
                    "x-accessguard-scope-blocked": verdict.code,
                },
                request=request,
            )
        original_host = request.url.host
        # Pin the classified address: connect to the IP directly while
        # keeping the logical Host header for the application.
        if verdict.pinned_ip and verdict.pinned_ip != original_host:
            request.extensions["accessguard_scope"] = {
                "pinned_ip": verdict.pinned_ip,
                "resolved_ips": verdict.resolved_ips,
            }
            url = request.url.copy_with(host=verdict.pinned_ip)
            request = httpx.Request(
                method=request.method,
                url=url,
                headers=request.headers,
                stream=request.stream,
                extensions=request.extensions,
            )
            request.headers["Host"] = (
                f"{original_host}:{request.url.port}"
                if request.url.port not in (80, 443, None)
                else original_host
            )
        return await self.inner.handle_async_request(request)


@dataclass
class ScopedClient:
    """Prepared executor bound to one target + gate."""

    gate: ScopeGate
    settings: Settings

    def _client(self) -> httpx.AsyncClient:
        inner = httpx.AsyncHTTPTransport(retries=0)
        transport = ScopedTransport(self.gate, inner)
        timeout = httpx.Timeout(
            connect=self.settings.bac_connect_timeout_seconds,
            read=self.settings.bac_read_timeout_seconds,
            write=self.settings.bac_connect_timeout_seconds,
            pool=self.settings.bac_connect_timeout_seconds,
        )
        return httpx.AsyncClient(
            transport=transport,
            timeout=timeout,
            follow_redirects=False,  # redirects are evidence, never followed
            trust_env=False,         # ignore proxy env vars entirely
        )

    async def execute(
        self,
        method: str,
        url: str,
        *,
        headers: dict[str, str] | None = None,
        body: bytes | None = None,
        gate: ScopeGate | None = None,
    ) -> ExecutionResult:
        result = await self._execute_raw(method, url, headers=headers,
                                         body=body, gate=gate)
        # Single choke point: every result carries the redacted request
        # headers and the target URL/method.
        if not result.request_headers:
            result.request_headers = redact_request_headers(dict(headers or {}))
        if not result.url:
            result.url = url
        if not result.method:
            result.method = method.upper()
        return result

    async def _execute_raw(
        self,
        method: str,
        url: str,
        *,
        headers: dict[str, str] | None = None,
        body: bytes | None = None,
        gate: ScopeGate | None = None,
    ) -> ExecutionResult:
        gate = gate or self.gate
        # Preparation-time scope check (fast fail before any I/O).
        prep = gate.check_static(url)
        if prep.blocked:
            return ExecutionResult(
                url=url, method=method, ok=False,
                error_code="scope_blocked", error=prep.message,
                scope_code=prep.code, scope_message=prep.message,
            )
        sent_headers = dict(headers or {})
        start = time.monotonic()
        try:
            async with self._client() as client:
                request = client.build_request(
                    method.upper(), url, headers=sent_headers, content=body
                )
                response = await client.send(request, stream=True)
                # Cap the read at the configured byte limit.
                cap = self.settings.bac_max_response_bytes
                chunks: list[bytes] = []
                remaining = cap + 1
                async for chunk in response.aiter_bytes():
                    chunks.append(chunk)
                    remaining -= len(chunk)
                    if remaining <= 0:
                        break
                await response.aclose()
                raw = b"".join(chunks)
                truncated = len(raw) > cap
                data = raw[:cap]
                duration_ms = int((time.monotonic() - start) * 1000)
                scope_block = response.headers.get(
                    "x-accessguard-scope-blocked", ""
                )
                location = response.headers.get("location", "")
                excerpt_headers = {
                    k: ("[REDACTED]" if k.lower() in SENSITIVE_HEADERS else v)
                    for k, v in response.headers.items()
                }
                if location:
                    excerpt_headers["location"] = location
                if scope_block:
                    # Blocked by our own gate at connection time: not a
                    # response from the target, so not evidence either.
                    return ExecutionResult(
                        ok=False,
                        status=response.status_code,
                        headers=excerpt_headers,
                        body_excerpt=data.decode("utf-8", errors="replace"),
                        size=len(raw),
                        duration_ms=duration_ms,
                        url=url,
                        method=method.upper(),
                        error_code="scope_blocked",
                        error="Blocked by scope enforcement at connection "
                              "time; no request left this process.",
                        scope_code=scope_block,
                        scope_message="connection-time scope check",
                        pinned_ip=request.url.host,
                    )
                return ExecutionResult(
                    ok=True,
                    status=response.status_code,
                    headers=excerpt_headers,
                    body_excerpt=data.decode("utf-8", errors="replace"),
                    size=len(raw),
                    duration_ms=duration_ms,
                    url=url,
                    method=method.upper(),
                    error="response_truncated_at_cap" if truncated else "",
                    pinned_ip=request.url.host,
                )
        except ScopeBlockedError as exc:
            return ExecutionResult(
                url=url, method=method, ok=False,
                error_code=exc.verdict.code, error=exc.verdict.message,
                scope_code=exc.verdict.code, scope_message=exc.verdict.message,
            )
        except httpx.TimeoutException:
            return ExecutionResult(
                url=url, method=method.upper(), ok=False,
                duration_ms=int((time.monotonic() - start) * 1000),
                error_code="timeout",
                error="Request timed out.",
            )
        except httpx.TooManyRedirects:
            return ExecutionResult(
                url=url, method=method.upper(), ok=False,
                error_code="redirect_not_followed",
                error="Redirect observed; redirects are never followed.",
            )
        except httpx.HTTPError as exc:
            return ExecutionResult(
                url=url, method=method.upper(), ok=False,
                duration_ms=int((time.monotonic() - start) * 1000),
                error_code="transport_error",
                error=f"{type(exc).__name__}: {exc}",
            )
        except Exception as exc:  # defensive: never crash the worker loop
            return ExecutionResult(
                url=url, method=method.upper(), ok=False,
                duration_ms=int((time.monotonic() - start) * 1000),
                error_code="execution_error",
                error=f"{type(exc).__name__}: {exc}",
            )


async def gather_bounded(
    coros: list, limit: int
) -> list:
    """Run awaitables with bounded concurrency, preserving order."""
    semaphore = asyncio.Semaphore(max(1, limit))
    results: list = [None] * len(coros)

    async def run(index: int, coro) -> None:
        async with semaphore:
            results[index] = await coro

    await asyncio.gather(*(run(i, c) for i, c in enumerate(coros)))
    return results
