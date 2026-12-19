"""In-memory sliding-window rate limiting.

Development-grade: limits live in this process only. A multi-process or
distributed deployment would move this to shared storage (e.g. Redis) —
documented as a known limitation, not a production claim.
"""

from __future__ import annotations

import threading
import time
from collections import deque

from app.core.errors import RateLimitedError

_lock = threading.Lock()
_buckets: dict[tuple[str, str], deque[float]] = {}
_MAX_BUCKETS = 10_000


def enforce_rate_limit(scope: str, key: str, limit: int, window_seconds: int) -> None:
    """Record an attempt for (scope, key); raise 429 when the window is full."""
    now = time.monotonic()
    bucket_key = (scope, key)
    with _lock:
        bucket = _buckets.get(bucket_key)
        if bucket is None:
            if len(_buckets) >= _MAX_BUCKETS:
                # Drop expired buckets to bound memory.
                for k in list(_buckets):
                    if not _buckets[k] or now - _buckets[k][-1] > window_seconds:
                        del _buckets[k]
            bucket = deque()
            _buckets[bucket_key] = bucket
        while bucket and now - bucket[0] > window_seconds:
            bucket.popleft()
        if len(bucket) >= limit:
            raise RateLimitedError()
        bucket.append(now)


def reset() -> None:
    """Test helper: clear all buckets."""
    with _lock:
        _buckets.clear()
