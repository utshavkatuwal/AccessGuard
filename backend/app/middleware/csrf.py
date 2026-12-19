"""CSRF protection: double-submit token + Origin validation.

Rules for state-changing methods (POST/PUT/PATCH/DELETE) under /api/:
  1. When the readable `accessguard_csrf` cookie is present, the request must
     carry an identical `X-CSRF-Token` header (constant-time compare).
  2. When no CSRF cookie exists yet (first contact, e.g. login), the request
     must come from an explicitly allowed Origin.
  3. When both a cookie and an Origin/Referer are present, both must be valid.
"""

from __future__ import annotations

import hmac

from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import JSONResponse

from app.core.config import Settings

STATE_CHANGING = {"POST", "PUT", "PATCH", "DELETE"}
CSRF_HEADER = "x-csrf-token"


def _origin_allowed(origin: str, settings: Settings) -> bool:
    return origin in settings.origin_list


def _referer_allowed(referer: str, settings: Settings) -> bool:
    # Compare the scheme://host[:port] prefix of the Referer.
    from urllib.parse import urlsplit

    parts = urlsplit(referer)
    if not parts.scheme or not parts.netloc:
        return False
    return _origin_allowed(f"{parts.scheme}://{parts.netloc}", settings)


def csrf_failure(message: str) -> JSONResponse:
    return JSONResponse(
        status_code=403,
        content={"error": {"code": "csrf_failed", "message": message}},
    )


class CSRFMiddleware(BaseHTTPMiddleware):
    def __init__(self, app, settings: Settings):
        super().__init__(app)
        self.settings = settings

    async def dispatch(self, request: Request, call_next):
        if (
            request.method in STATE_CHANGING
            and request.url.path.startswith("/api/")
        ):
            settings = self.settings
            cookie_token = request.cookies.get(settings.csrf_cookie_name)
            header_token = request.headers.get(CSRF_HEADER)

            if cookie_token:
                if not header_token or not hmac.compare_digest(
                    cookie_token, header_token
                ):
                    return csrf_failure(
                        "Missing or invalid CSRF token. Reload the page "
                        "and try again."
                    )

            origin = request.headers.get("origin")
            referer = request.headers.get("referer")
            if origin:
                if not _origin_allowed(origin, settings):
                    return csrf_failure("Request origin is not allowed.")
            elif referer:
                if not _referer_allowed(referer, settings):
                    return csrf_failure("Request origin is not allowed.")
            elif not cookie_token:
                # No cookie, no Origin/Referer: cannot establish trust.
                return csrf_failure("Request origin could not be verified.")

        return await call_next(request)
