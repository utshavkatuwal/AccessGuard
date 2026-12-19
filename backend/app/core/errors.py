"""Structured application errors and their exception handlers.

Every error response has the same shape:
    {"error": {"code": "...", "message": "...", "details": [...]}}
Internal exception details are logged server-side and never returned.
"""

from __future__ import annotations

import logging

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

logger = logging.getLogger("accessguard.errors")


class AppError(Exception):
    def __init__(
        self,
        code: str,
        message: str,
        status_code: int = 400,
        details: list | None = None,
    ) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.status_code = status_code
        self.details = details


class ValidationError(AppError):
    def __init__(self, message: str, details: list | None = None) -> None:
        super().__init__("validation_error", message, 400, details)


class UnauthorizedError(AppError):
    def __init__(self, code: str = "authentication_required",
                 message: str = "Sign in to continue.") -> None:
        super().__init__(code, message, 401)


class ForbiddenError(AppError):
    def __init__(self, code: str = "forbidden",
                 message: str = "This action is not permitted.") -> None:
        super().__init__(code, message, 403)


class NotFoundError(AppError):
    def __init__(self, message: str = "Resource not found.") -> None:
        # 404 is also returned for resources owned by other users, so the API
        # never confirms that an id exists (anti-IDOR).
        super().__init__("not_found", message, 404)


class ConflictError(AppError):
    def __init__(self, code: str, message: str,
                 details: list | None = None) -> None:
        super().__init__(code, message, 409, details)


class RateLimitedError(AppError):
    def __init__(self) -> None:
        super().__init__(
            "rate_limited",
            "Too many attempts. Please wait a moment and try again.",
            429,
        )


def _error_payload(code: str, message: str, details: list | None = None) -> dict:
    error: dict = {"code": code, "message": message}
    if details:
        error["details"] = details
    return {"error": error}


def register_exception_handlers(app: FastAPI) -> None:
    @app.exception_handler(AppError)
    async def _app_error(_request: Request, exc: AppError) -> JSONResponse:
        return JSONResponse(
            status_code=exc.status_code,
            content=_error_payload(exc.code, exc.message, exc.details),
        )

    @app.exception_handler(RequestValidationError)
    async def _request_validation(
        _request: Request, exc: RequestValidationError
    ) -> JSONResponse:
        details = [
            {
                "field": ".".join(str(p) for p in err.get("loc", ()) if p != "body"),
                "message": err.get("msg", "Invalid value"),
            }
            for err in exc.errors()
        ]
        return JSONResponse(
            status_code=422,
            content=_error_payload(
                "validation_error", "Some fields need attention.", details
            ),
        )

    @app.exception_handler(StarletteHTTPException)
    async def _http_exception(
        _request: Request, exc: StarletteHTTPException
    ) -> JSONResponse:
        code = {
            401: "authentication_required",
            403: "forbidden",
            404: "not_found",
            405: "method_not_allowed",
        }.get(exc.status_code, "http_error")
        detail = exc.detail if isinstance(exc.detail, str) else "Request failed."
        return JSONResponse(
            status_code=exc.status_code,
            content=_error_payload(code, detail),
            headers=getattr(exc, "headers", None),
        )

    @app.exception_handler(Exception)
    async def _unhandled(_request: Request, exc: Exception) -> JSONResponse:
        logger.exception("Unhandled error: %s", exc)
        return JSONResponse(
            status_code=500,
            content=_error_payload(
                "internal_error", "Something went wrong on our side. Please try again."
            ),
        )
