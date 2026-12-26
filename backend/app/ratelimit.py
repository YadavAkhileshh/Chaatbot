"""Simple in-memory fixed-window rate limiter per client IP.

Resets on process restart and is per worker. Suitable for a single-instance demo.
"""

from __future__ import annotations

import time
from collections import defaultdict, deque

from fastapi import HTTPException, Request

_buckets: dict[str, deque[float]] = defaultdict(deque)
_MAX_BUCKETS = 5000


def _client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for", "")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


def rate_limit(name: str, max_requests: int, window_seconds: int = 60):
    def dependency(request: Request):
        now = time.monotonic()
        cutoff = now - window_seconds
        key = f"{name}:{_client_ip(request)}"

        if len(_buckets) > _MAX_BUCKETS:
            stale = [k for k, q in _buckets.items() if not q or q[-1] < cutoff]
            for k in stale:
                _buckets.pop(k, None)

        bucket = _buckets[key]
        while bucket and bucket[0] < cutoff:
            bucket.popleft()
        if len(bucket) >= max_requests:
            raise HTTPException(
                status_code=429,
                detail="Too many requests. Please wait a moment and try again.",
            )
        bucket.append(now)

    return dependency
