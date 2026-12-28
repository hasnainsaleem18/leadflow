import pytest
from fastapi.testclient import TestClient
from pydantic import BaseModel, ValidationError

from app.config import Settings
from app.main import create_app

ORIGIN = "http://localhost:3000"


class Payload(BaseModel):
    age: int


def make_client(environment: str = "test") -> TestClient:
    app = create_app(Settings(environment=environment, cors_origins=[ORIGIN], _env_file=None))

    @app.get("/boom")
    def boom() -> None:
        raise RuntimeError("secret database password")

    @app.post("/echo")
    def echo(payload: Payload) -> Payload:
        return payload

    return TestClient(app)


def test_health() -> None:
    response = make_client().get("/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok"}
    assert response.headers["X-Request-ID"]


def test_not_found_uses_error_shape() -> None:
    response = make_client().get("/missing")
    error = response.json()["error"]
    assert response.status_code == 404
    assert error["code"] == "not_found"
    assert error["request_id"] == response.headers["X-Request-ID"]


def test_method_not_allowed_keeps_allow_header() -> None:
    response = make_client().post("/health")
    assert response.status_code == 405
    # Newer Starlette versions also allow HEAD wherever GET is allowed.
    assert {m.strip() for m in response.headers["Allow"].split(",")} - {"HEAD"} == {"GET"}


def test_validation_error_does_not_echo_input() -> None:
    response = make_client().post("/echo", json={"age": "jane@example.com"})
    assert response.status_code == 422
    assert response.json()["error"]["details"][0]["field"] == "body.age"
    assert "jane@example.com" not in response.text


def test_unexpected_error_is_contained_and_keeps_cors() -> None:
    response = make_client().get("/boom", headers={"Origin": ORIGIN})
    assert response.status_code == 500
    assert response.json()["error"]["code"] == "internal_error"
    assert "password" not in response.text
    assert response.headers["Access-Control-Allow-Origin"] == ORIGIN


def test_unknown_origin_gets_no_cors_header() -> None:
    response = make_client().get("/health", headers={"Origin": "https://evil.example"})
    assert "Access-Control-Allow-Origin" not in response.headers


def test_api_docs_hidden_in_production() -> None:
    assert make_client("production").get("/openapi.json").status_code == 404
    assert make_client("test").get("/openapi.json").status_code == 200


def test_wildcard_origin_rejected() -> None:
    with pytest.raises(ValidationError):
        Settings(cors_origins=["*"], _env_file=None)
