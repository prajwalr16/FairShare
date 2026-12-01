from __future__ import annotations

from fastapi import Request
from slowapi import Limiter
from slowapi.util import get_remote_address

from .security import extract_verified_sub


def get_request_identifier(request: Request) -> str:
    """Rate-limit by verified JWT subject when valid, else fallback to client IP.

    Unverified or malformed Authorization headers never get custom buckets.
    """
    sub = extract_verified_sub(request.headers.get("authorization"))
    if sub:
        return f"user:{sub}"
    return get_remote_address(request)


limiter = Limiter(
    key_func=get_request_identifier,
    headers_enabled=False,
)
