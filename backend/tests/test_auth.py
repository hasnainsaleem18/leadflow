import time
from uuid import uuid4

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import ec
from fastapi.testclient import TestClient
from pydantic import SecretStr

from app.auth import AuthUnavailable, TokenVerifier
from app.config import Settings
from app.main import create_app

SECRET = "test-secret-" + "0123456789" * 6
USER_ID = str(uuid4())


def settings(**extra: object) -> Settings:
    base: dict[str, object] = {"environment": "test", "supabase_jwt_secret": SecretStr(SECRET)}
    return Settings(_env_file=None, **{**base, **extra})  # type: ignore[arg-type]


def token(
    secret: str = SECRET,
    algorithm: str = "HS256",
    **overrides: object,
) -> str:
    claims: dict[str, object] = {
        "sub": USER_ID,
        "aud": "authenticated",
        "exp": int(time.time()) + 600,
        "email": "owner@example.com",
        "role": "authenticated",
    }
    claims.update(overrides)
    claims = {k: v for k, v in claims.items() if v is not None}
    return jwt.encode(claims, secret, algorithm=algorithm)


def call(client: TestClient, value: str | None) -> object:
    headers = {"Authorization": value} if value is not None else {}
    return client.get("/me", headers=headers)


@pytest.fixture
def client() -> TestClient:
    return TestClient(create_app(settings()))


def test_valid_token_returns_user(client: TestClient) -> None:
    response = client.get("/me", headers={"Authorization": f"Bearer {token()}"})
    assert response.status_code == 200
    assert response.json() == {"id": USER_ID, "email": "owner@example.com"}


def test_bearer_scheme_is_case_insensitive(client: TestClient) -> None:
    response = client.get("/me", headers={"Authorization": f"bearer {token()}"})
    assert response.status_code == 200


@pytest.mark.parametrize("header", [None, "", "Bearer", "Bearer ", "Basic abc", "garbage"])
def test_missing_or_malformed_header_is_401(client: TestClient, header: str | None) -> None:
    headers = {} if header is None else {"Authorization": header}
    response = client.get("/me", headers=headers)
    assert response.status_code == 401
    assert response.json()["error"]["code"] == "unauthorized"
    assert response.headers["WWW-Authenticate"] == "Bearer"


@pytest.mark.parametrize(
    "bad",
    [
        token(exp=int(time.time()) - 3600),
        token(secret="another-secret-that-is-also-long-enough-0123456789"),
        token(aud="someone-else"),
        token(aud=None),
        token(exp=None),
        token(sub=None),
        token(sub="not-a-uuid"),
        "not.a.jwt",
    ],
)
def test_bad_tokens_are_401(client: TestClient, bad: str) -> None:
    response = client.get("/me", headers={"Authorization": f"Bearer {bad}"})
    assert response.status_code == 401
    assert bad not in response.text


def test_unsigned_alg_none_token_rejected(client: TestClient) -> None:
    claims = {"sub": USER_ID, "aud": "authenticated", "exp": int(time.time()) + 600}
    unsigned = jwt.encode(claims, "", algorithm="none")
    response = client.get("/me", headers={"Authorization": f"Bearer {unsigned}"})
    assert response.status_code == 401


def test_other_hmac_algorithms_rejected(client: TestClient) -> None:
    response = client.get("/me", headers={"Authorization": f"Bearer {token(algorithm='HS512')}"})
    assert response.status_code == 401


def test_issuer_checked_only_when_configured() -> None:
    strict = TestClient(create_app(settings(jwt_issuer="https://p.supabase.co/auth/v1")))
    good = token(iss="https://p.supabase.co/auth/v1")
    wrong = token(iss="https://evil.example")
    assert strict.get("/me", headers={"Authorization": f"Bearer {good}"}).status_code == 200
    assert strict.get("/me", headers={"Authorization": f"Bearer {wrong}"}).status_code == 401
    assert strict.get("/me", headers={"Authorization": f"Bearer {token()}"}).status_code == 401


def test_email_is_optional(client: TestClient) -> None:
    response = client.get("/me", headers={"Authorization": f"Bearer {token(email=None)}"})
    assert response.json()["email"] is None


def test_unconfigured_verification_is_503() -> None:
    app_client = TestClient(create_app(Settings(environment="test", _env_file=None)))
    response = app_client.get("/me", headers={"Authorization": f"Bearer {token()}"})
    assert response.status_code == 503
    assert response.json()["error"]["code"] == "service_unavailable"


def test_health_stays_public(client: TestClient) -> None:
    assert client.get("/health").status_code == 200


class FakeAsymmetric:
    """Stands in for a JWKS endpoint: one EC key pair, no network."""

    def __init__(self, reachable: bool = True) -> None:
        self.private = ec.generate_private_key(ec.SECP256R1())
        self.reachable = reachable

    def key_for(self, token: str) -> tuple[object, list[str]]:
        if not self.reachable:
            raise AuthUnavailable("down")
        return self.private.public_key(), ["ES256"]


def es256_token(key: FakeAsymmetric) -> str:
    claims = {"sub": USER_ID, "aud": "authenticated", "exp": int(time.time()) + 600}
    return jwt.encode(claims, key.private, algorithm="ES256")


def test_asymmetric_token_verifies_and_foreign_key_fails() -> None:
    key = FakeAsymmetric()
    verifier = TokenVerifier(key, "authenticated", None)
    assert str(verifier.verify(es256_token(key)).id) == USER_ID
    other = FakeAsymmetric()
    with pytest.raises(Exception, match="invalid token"):
        verifier.verify(es256_token(other))


def test_key_server_outage_is_503_not_401() -> None:
    app = create_app(settings())
    app.state.token_verifier = TokenVerifier(FakeAsymmetric(reachable=False), "authenticated", None)
    response = TestClient(app).get("/me", headers={"Authorization": f"Bearer {token()}"})
    assert response.status_code == 503
