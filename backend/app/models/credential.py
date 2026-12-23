"""Encrypted credentials for target-application test identities.

These are secrets belonging to accounts on the application UNDER TEST —
never AccessGuard platform credentials. Values are stored only as Fernet
ciphertext (key from CREDENTIALS_ENCRYPTION_KEY); the plaintext never
appears in any API response, log line, or evidence record.
"""

from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, String, Text, func
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base


class TestIdentityCredential(Base):
    """One encrypted credential for one test identity.

    auth_type selects the shape of the decrypted JSON payload:
      bearer        {"token": "..."}
      cookie        {"name": "...", "value": "..."}
      basic         {"username": "...", "password": "..."}
      custom_header {"name": "...", "value": "..."}
    """

    __tablename__ = "test_identity_credentials"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    identity_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("test_identities.id", ondelete="CASCADE"),
        unique=True,
        index=True,
    )
    auth_type: Mapped[str] = mapped_column(String(24))
    # Fernet token (base64 ciphertext) of the JSON payload above.
    encrypted_payload: Mapped[str] = mapped_column(Text)
    # Non-secret display hint (header/cookie name, basic username mask).
    header_name: Mapped[str] = mapped_column(String(64), default="")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    identity: Mapped["TestIdentity"] = relationship(  # noqa: F821
        back_populates="credential"
    )
