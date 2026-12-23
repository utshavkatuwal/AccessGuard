"""Encrypted credential handling for target-app test identities.

Rules enforced here (and only here):
- Plaintext exists only transiently inside this module's functions and
  inside the execution worker while a request is built. It is never
  written to the database (only Fernet ciphertext), never returned by an
  API response, never logged, and never included in evidence.
- If CREDENTIALS_ENCRYPTION_KEY is unset, configuring a credential is
  refused with 503 (CredentialEncryptionUnavailable) — there is no
  plaintext fallback.
"""

from __future__ import annotations

import base64
import hashlib
import json
import logging
from typing import Any

from cryptography.fernet import Fernet, InvalidToken

from app.core.config import Settings

logger = logging.getLogger("accessguard.bac.credentials")

AUTH_TYPES = ("bearer", "cookie", "basic", "custom_header")


class CredentialEncryptionUnavailable(Exception):
    """Raised when the operator has not configured an encryption key."""


class CredentialDecryptionError(Exception):
    """Raised when stored ciphertext cannot be decrypted (key rotated/lost)."""


def _fernet(settings: Settings) -> Fernet:
    key = (settings.credentials_encryption_key or "").strip()
    if not key:
        raise CredentialEncryptionUnavailable(
            "CREDENTIALS_ENCRYPTION_KEY is not configured. Set it in .env "
            "before storing target-app credentials."
        )
    # Accept both raw Fernet keys and (dev convenience) arbitrary pass
    # phrases by deriving a stable Fernet key from them.
    try:
        Fernet(key.encode("utf-8"))
    except (ValueError, TypeError):
        digest = hashlib.sha256(key.encode("utf-8")).digest()
        key = base64.urlsafe_b64encode(digest).decode("ascii")
    return Fernet(key.encode("utf-8"))


def encrypt_payload(settings: Settings, payload: dict[str, Any]) -> str:
    """Encrypt a credential payload (JSON-serializable) to a Fernet token."""
    token = _fernet(settings).encrypt(
        json.dumps(payload, separators=(",", ":")).encode("utf-8")
    )
    return token.decode("ascii")


def decrypt_payload(settings: Settings, token: str) -> dict[str, Any]:
    """Decrypt a stored Fernet token. Never logs the token or the result."""
    try:
        raw = _fernet(settings).decrypt(token.encode("ascii"))
    except InvalidToken as exc:
        raise CredentialDecryptionError(
            "Stored credential could not be decrypted. It may have been "
            "stored under a different encryption key."
        ) from exc
    except CredentialEncryptionUnavailable:
        raise
    except Exception as exc:  # malformed token
        raise CredentialDecryptionError("Stored credential is malformed.") from exc
    value = json.loads(raw.decode("utf-8"))
    if not isinstance(value, dict):
        raise CredentialDecryptionError("Stored credential payload is invalid.")
    return value


def mask_display(auth_type: str, payload: dict[str, Any]) -> str:
    """Non-secret display hint shown in the UI after configuration."""
    if auth_type == "basic":
        user = str(payload.get("username", ""))
        return f"{user[:3]}… (password stored)"
    if auth_type in ("cookie", "custom_header"):
        name = str(payload.get("name", ""))
        return f"{name} (value stored)"
    token = str(payload.get("token", ""))
    if len(token) > 8:
        return f"{token[:4]}…{token[-4:]}"
    return "value stored"


def build_auth_material(
    auth_type: str, payload: dict[str, Any]
) -> tuple[dict[str, str], str]:
    """Turn a decrypted payload into request headers.

    Returns (headers, redaction_note). The header VALUES are secrets and
    must be redacted before any persistence or logging — execution.py
    applies redaction before writing test_executions rows.
    """
    if auth_type == "bearer":
        token = str(payload.get("token", ""))
        return {"Authorization": f"Bearer {token}"}, "bearer"
    if auth_type == "basic":
        user = str(payload.get("username", ""))
        password = str(payload.get("password", ""))
        raw = base64.b64encode(f"{user}:{password}".encode()).decode()
        return {"Authorization": f"Basic {raw}"}, "basic"
    if auth_type == "cookie":
        name = str(payload.get("name", "session"))
        value = str(payload.get("value", ""))
        return {"Cookie": f"{name}={value}"}, "cookie"
    if auth_type == "custom_header":
        name = str(payload.get("name", "X-API-Key"))
        value = str(payload.get("value", ""))
        return {name: value}, "custom_header"
    raise ValueError(f"Unsupported auth type: {auth_type}")


def redact_headers(headers: dict[str, str]) -> dict[str, str]:
    """Replace secret header values with [REDACTED] for storage/evidence."""
    sensitive = {
        "authorization", "cookie", "set-cookie", "proxy-authorization",
        "x-api-key", "x-auth-token", "x-access-token",
    }
    redacted: dict[str, str] = {}
    for key, value in headers.items():
        if key.lower() in sensitive or key.lower().startswith("x-"):
            redacted[key] = "[REDACTED]"
        else:
            redacted[key] = value
    return redacted
