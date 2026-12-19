"""Body size cap and rate limits. No database needed."""

import asyncio
from collections.abc import Iterator
from typing import Any
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError
from starlette.types import Message

from app.main import create_app
from app.protection import Limit, ProtectionMiddleware, RateLimiter, client_key
from app.stores import InMemoryBusinessStore
from tests.test_auth import settings

GOOD = {"name": "Sam", "email": "sam@example.com"}


class Clock:
    def __init__(self) -> None:
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now


def test_limiter_allows_up_to_the_limit_then_reports_the_wait() -> None:
    clock = Clock()
    limiter = RateLimiter(Limit(2, 60), clock)
    assert limiter.hit("a") is None
    clock.now += 10
    assert limiter.hit("a") is None
    assert limiter.hit("a") == 50


def test_limiter_window_slides_and_refusals_do_not_extend_it() -> None:
    clock = Clock()
    limiter = RateLimiter(Limit(1, 60), clock)
    assert limiter.hit("a") is None
    clock.now += 59
    assert limiter.hit("a") == 1
    assert limiter.hit("a") == 1
    clock.now += 1
    assert limiter.hit("a") is None


def test_limiter_counts_keys_separately() -> None:
    limiter = RateLimiter(Limit(1, 60), Clock())
    assert limiter.hit("a") is None
    assert limiter.hit("b") is None


def test_limiter_memory_is_bounded() -> None:
    limiter = RateLimiter(Limit(1, 60), Clock(), max_keys=100)
    for n in range(1000):
        limiter.hit(str(n))
    assert len(limiter) == 100


@pytest.mark.parametrize(
    ("host", "expected"),
    [
        ("203.0.113.7", "203.0.113.7"),
        ("2001:db8:1:2:aaaa::1", "2001:db8:1:2::/64"),
        ("2001:db8:1:2:bbbb::9", "2001:db8:1:2::/64"),
        ("2001:db8:1:3::1", "2001:db8:1:3::/64"),
        ("::ffff:203.0.113.7", "203.0.113.7"),
        ("testclient", "testclient"),
    ],
)
def test_client_key(host: str, expected: str) -> None:
    assert client_key({"client": (host, 1234)}) == expected


def test_client_key_without_an_address() -> None:
    assert client_key({"client": None}) == "unknown"


@pytest.fixture
def client() -> Iterator[TestClient]:
    app = create_app(
        settings(
            public_requests_per_minute=5, public_submissions_per_10_minutes=2, max_body_bytes=1024
        ),
        business_store=InMemoryBusinessStore(),
    )
    with TestClient(app, client=("203.0.113.7", 5000)) as test_client:
        yield test_client


def submit(client: TestClient, body: Any = GOOD, **kwargs: Any) -> Any:
    return client.post(f"/public/forms/lf_{uuid4().hex}/leads", json=body, **kwargs)


def test_submissions_are_limited_across_keys(client: TestClient) -> None:
    assert [submit(client).status_code for _ in range(3)] == [404, 404, 429]


def test_invalid_submissions_count_too(client: TestClient) -> None:
    assert [submit(client, {}).status_code for _ in range(3)] == [422, 422, 429]


def test_malformed_json_counts_too(client: TestClient) -> None:
    path = "/public/forms/x/leads"
    headers = {"Content-Type": "application/json"}
    codes = [client.post(path, content=b"{", headers=headers).status_code for _ in range(3)]
    assert codes == [422, 422, 429]


def test_refusal_has_the_standard_shape_and_a_retry_time(client: TestClient) -> None:
    for _ in range(2):
        submit(client)
    response = submit(client, headers={"Origin": "http://localhost:3000"})
    error = response.json()["error"]
    assert error["code"] == "rate_limited"
    assert error["request_id"] == response.headers["X-Request-ID"]
    assert 1 <= int(response.headers["Retry-After"]) <= 600
    assert response.headers["Cache-Control"] == "no-store"
    assert response.headers["Access-Control-Allow-Origin"] == "*"  # public route: any site


def test_lookups_are_limited(client: TestClient) -> None:
    codes = [client.get(f"/public/forms/lf_{uuid4().hex}").status_code for _ in range(6)]
    assert codes == [404] * 5 + [429]


def test_spoofed_forwarded_header_does_not_reset_the_limit(client: TestClient) -> None:
    codes = [
        submit(client, headers={"X-Forwarded-For": f"198.51.100.{n}"}).status_code for n in range(3)
    ]
    assert codes == [404, 404, 429]


def test_another_address_is_unaffected(client: TestClient) -> None:
    for _ in range(3):
        submit(client)
    other = TestClient(client.app, client=("198.51.100.20", 5000))
    assert submit(other).status_code == 404


def test_routes_outside_public_are_not_limited(client: TestClient) -> None:
    assert {client.get("/health").status_code for _ in range(20)} == {200}


def test_declared_oversized_body_is_refused(client: TestClient) -> None:
    response = submit(client, {**GOOD, "message": "x" * 2000})
    assert response.status_code == 413
    assert response.json()["error"]["code"] == "payload_too_large"


def test_cap_covers_signed_in_routes_too(client: TestClient) -> None:
    response = client.post("/businesses", json={"name": "x" * 2000})
    assert response.status_code == 413


def test_chunked_body_without_a_length_is_refused(client: TestClient) -> None:
    def chunks() -> Iterator[bytes]:
        for _ in range(4):
            yield b" " * 400

    response = client.post(
        "/public/forms/x/leads", content=chunks(), headers={"Content-Type": "application/json"}
    )
    assert response.status_code == 413


def test_reading_stops_as_soon_as_the_cap_is_passed() -> None:
    received = 0
    sent: list[Message] = []

    async def receive() -> Message:
        nonlocal received
        received += 1
        assert received < 10, "kept reading an endless body"
        return {"type": "http.request", "body": b"x" * 400, "more_body": True}

    async def send(message: Message) -> None:
        sent.append(message)

    async def never(*_: Any) -> None:
        raise AssertionError("the application must not be called")

    limiter = RateLimiter(Limit(10, 60))
    middleware = ProtectionMiddleware(never, 1000, limiter, limiter)
    scope = {
        "type": "http",
        "method": "POST",
        "path": "/businesses",
        "headers": [],
        "state": {"request_id": "test"},
    }
    asyncio.run(middleware(scope, receive, send))
    assert received == 3
    assert sent[0]["status"] == 413


@pytest.mark.parametrize(
    "field", ["max_body_bytes", "public_requests_per_minute", "public_submissions_per_10_minutes"]
)
def test_limits_must_be_positive(field: str) -> None:
    with pytest.raises(ValidationError):
        settings(**{field: 0})
