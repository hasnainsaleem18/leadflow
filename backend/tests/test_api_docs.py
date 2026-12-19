"""docs/api.md must keep up with the public routes, and the generated OpenAPI must explain them."""

from pathlib import Path

from fastapi.testclient import TestClient

from app.main import create_app
from tests.test_auth import settings

DOC = (Path(__file__).resolve().parents[2] / "docs" / "api.md").read_text()


def public_operations() -> list[tuple[str, str, dict[str, object]]]:
    spec = TestClient(create_app(settings())).get("/openapi.json").json()
    return [
        (method.upper(), path, operation)
        for path, item in spec["paths"].items()
        if path.startswith("/public/")
        for method, operation in item.items()
    ]


def test_every_public_route_is_in_the_api_guide() -> None:
    operations = public_operations()
    assert len(operations) == 2
    for method, path, _ in operations:
        documented = path.replace("{public_key}", "{key}")  # the guide calls it {key}
        assert f"`{method} {documented}`" in DOC, f"docs/api.md does not describe {method} {path}"


def test_every_public_route_has_a_summary_and_documented_errors() -> None:
    for method, path, operation in public_operations():
        assert operation.get("summary"), f"{method} {path} has no summary"
        responses = operation["responses"]
        assert isinstance(responses, dict)
        assert {"404", "429"} <= set(responses), f"{method} {path} omits 404/429"


def test_every_error_code_the_public_routes_return_is_in_the_guide() -> None:
    for code in (
        "form_not_found",
        "consent_changed",
        "consent_required",
        "validation_error",
        "rate_limited",
        "payload_too_large",
    ):
        assert f"`{code}`" in DOC


def test_the_error_codes_in_the_guide_are_real() -> None:
    # The guide must not promise codes the code never returns.
    source = "".join(p.read_text() for p in (Path(__file__).parents[1] / "app").glob("*.py"))
    for code in (
        "form_not_found",
        "consent_changed",
        "consent_required",
        "validation_error",
        "rate_limited",
        "payload_too_large",
    ):
        assert f'"{code}"' in source, f"{code} is documented but never returned"


def test_the_documented_limits_match_the_settings() -> None:
    config = settings()
    assert f"{config.public_submissions_per_10_minutes} lead submissions per 10 minutes" in DOC
    assert f"{config.public_requests_per_minute} requests a minute" in DOC
    assert f"{config.max_body_bytes // 1024} KiB" in DOC
