"""Authentication endpoints: register, login, logout, me."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Request, Response, status

from app.core.config import get_settings
from app.core.dependencies import CurrentUser, DbDep, rate_limit
from app.core.security import (
    clear_csrf_cookie,
    clear_session_cookie,
    generate_csrf_token,
    set_csrf_cookie,
    set_session_cookie,
)
from app.schemas.auth import AuthResponse, LoginRequest, RegisterRequest, UserOut
from app.services import auth_service

router = APIRouter(prefix="/auth", tags=["auth"])


def _issue_csrf(request: Request, response: Response) -> None:
    """Ensure a readable CSRF cookie exists for the double-submit check."""
    settings = get_settings()
    token = request.cookies.get(settings.csrf_cookie_name) or generate_csrf_token()
    set_csrf_cookie(response, token, settings)


@router.post(
    "/register",
    status_code=status.HTTP_201_CREATED,
    response_model=AuthResponse,
    dependencies=[Depends(rate_limit("register", "register_rate_limit"))],
)
def register(data: RegisterRequest, request: Request,
             response: Response, db: DbDep) -> AuthResponse:
    user = auth_service.register_user(
        db, username=data.username, email=data.email, password=data.password
    )
    _issue_csrf(request, response)
    return AuthResponse(user=UserOut.model_validate(user))


@router.post("/login", response_model=AuthResponse,
             dependencies=[Depends(rate_limit("login", "login_rate_limit"))])
def login(data: LoginRequest, request: Request, response: Response,
          db: DbDep) -> AuthResponse:
    user = auth_service.authenticate(
        db, username=data.username, password=data.password,
        client_ip=request.client.host if request.client else "unknown",
    )
    raw_token, _session = auth_service.start_session(
        db, user, get_settings()
    )
    settings = get_settings()
    set_session_cookie(response, raw_token, settings)
    set_csrf_cookie(response, generate_csrf_token(), settings)
    return AuthResponse(user=UserOut.model_validate(user))


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout(response: Response, current: CurrentUser, db: DbDep) -> None:
    user, session = current
    auth_service.logout(db, user, session)
    settings = get_settings()
    clear_session_cookie(response, settings)
    clear_csrf_cookie(response, settings)


@router.get("/me", response_model=AuthResponse)
def me(request: Request, response: Response,
       current: CurrentUser) -> AuthResponse:
    user, _session = current
    # Refresh the CSRF cookie on every session check so the frontend can
    # always echo a valid token (it is re-issued after login too).
    _issue_csrf(request, response)
    return AuthResponse(user=UserOut.model_validate(user))
