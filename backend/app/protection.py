"""Abuse protection that runs before routing: a body size cap and per-client rate limits.

Both live in one plain ASGI middleware, so they apply before FastAPI reads or parses a body
and also count requests that would fail validation.
"""

import ipaddress
import math
import re
import time
from collections import OrderedDict, deque
from collections.abc import Callable
from dataclasses import dataclass
from threading import Lock

from starlette.requests import Request
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.errors import error_response

_PUBLIC_PREFIX = "/public/"
_SUBMIT_PATH = re.compile(r"/public/forms/[^/]+/leads/?")
_IMPORT_PATH = re.compile(r"/businesses/[0-9a-fA-F-]{36}/leads/import/?")


@dataclass(frozen=True)
class Limit:
    max_requests: int
    window_seconds: float


class RateLimiter:
    """Sliding-window counter per key, held in memory.

    State is per process. The number of tracked keys is capped (least recently seen go first),
    so a flood from many addresses cannot grow memory without bound.
    """

    def __init__(
        self,
        limit: Limit,
        clock: Callable[[], float] = time.monotonic,
        max_keys: int = 50_000,
    ) -> None:
        self._limit = limit
        self._clock = clock
        self._max_keys = max_keys
        self._hits: OrderedDict[str, deque[float]] = OrderedDict()
        self._lock = Lock()

    def hit(self, key: str) -> int | None:
        """Record a request. Returns None if allowed, else whole seconds until a retry can work.

        Refused requests are not recorded, so retrying early does not extend the wait.
        """
        with self._lock:
            now = self._clock()
            hits = self._hits.get(key)
            if hits is None:
                while len(self._hits) >= self._max_keys:
                    self._hits.popitem(last=False)
                hits = self._hits[key] = deque()
            else:
                self._hits.move_to_end(key)
            while hits and hits[0] <= now - self._limit.window_seconds:
                hits.popleft()
            if len(hits) >= self._limit.max_requests:
                return max(1, math.ceil(hits[0] + self._limit.window_seconds - now))
            hits.append(now)
            return None

    def __len__(self) -> int:
        return len(self._hits)


def client_key(scope: Scope) -> str:
    """The address to count against. IPv6 is grouped by /64, which one visitor usually owns."""
    client = scope.get("client")
    host = str(client[0]) if client else "unknown"
    try:
        address = ipaddress.ip_address(host)
    except ValueError:
        return host
    if isinstance(address, ipaddress.IPv6Address):
        if address.ipv4_mapped:
            return str(address.ipv4_mapped)
        return str(ipaddress.ip_network((int(address) >> 64 << 64, 64)))
    return str(address)


class ProtectionMiddleware:
    def __init__(
        self,
        app: ASGIApp,
        max_body_bytes: int,
        requests: RateLimiter,
        submissions: RateLimiter,
        max_import_bytes: int | None = None,
    ) -> None:
        self.app = app
        self.max_body_bytes = max_body_bytes
        # Only the CSV import may be larger; every other route keeps the small cap.
        self.max_import_bytes = max_import_bytes or max_body_bytes
        self.requests = requests
        self.submissions = submissions

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        retry_after = self._rate_limit(scope)
        if retry_after is not None:
            response = error_response(
                Request(scope), 429, "rate_limited", "Too many requests. Try again later."
            )
            response.headers["Retry-After"] = str(retry_after)
            response.headers["Cache-Control"] = "no-store"
            await response(scope, receive, send)
            return

        limit = self.max_body_bytes
        if scope["method"] == "POST" and _IMPORT_PATH.fullmatch(scope["path"]):
            limit = self.max_import_bytes
        body = await self._read_body(scope, receive, limit)
        if body is None:
            response = error_response(
                Request(scope), 413, "payload_too_large", "The request is too large."
            )
            await response(scope, receive, send)
            return

        replayed = False

        async def replay() -> Message:
            nonlocal replayed
            if replayed:
                return await receive()
            replayed = True
            return {"type": "http.request", "body": body, "more_body": False}

        await self.app(scope, replay, send)

    def _rate_limit(self, scope: Scope) -> int | None:
        path: str = scope["path"]
        if not path.startswith(_PUBLIC_PREFIX):
            return None
        key = client_key(scope)
        wait = self.requests.hit(key)
        if wait is None and scope["method"] == "POST" and _SUBMIT_PATH.fullmatch(path):
            wait = self.submissions.hit(key)
        return wait

    async def _read_body(self, scope: Scope, receive: Receive, limit: int) -> bytes | None:
        """The whole body, or None as soon as it is known to exceed the cap."""
        for name, value in scope["headers"]:
            if name == b"content-length" and value.isdigit() and int(value) > limit:
                return None
        # Content-Length can be absent (chunked uploads), so the bytes are counted as well.
        chunks: list[bytes] = []
        size = 0
        while True:
            message = await receive()
            if message["type"] != "http.request":  # client went away
                break
            chunk: bytes = message.get("body", b"")
            size += len(chunk)
            if size > limit:
                return None
            chunks.append(chunk)
            if not message.get("more_body", False):
                break
        return b"".join(chunks)
