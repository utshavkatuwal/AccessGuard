"""Structured JSON export (schema-versioned).

The export IS the snapshot: same camelCase document the PDF/HTML render
from, serialized verbatim. Secrets were already scrubbed when the
snapshot was built; this layer adds nothing and removes nothing.
"""

from __future__ import annotations

import json
from typing import Any


def render(snapshot: dict[str, Any]) -> bytes:
    """Serialize the snapshot as pretty-printed UTF-8 JSON."""
    return json.dumps(
        snapshot,
        indent=2,
        ensure_ascii=False,
        default=str,
    ).encode("utf-8")
