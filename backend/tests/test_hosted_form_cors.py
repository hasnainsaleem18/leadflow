"""The hosted form page posts to the API from the visitor's browser, so CORS must allow it."""

# ruff: noqa: F811

from tests.test_businesses import Api, api  # noqa: F401  (shared fixture)
from tests.test_forms import enable, setup

WEB = "http://localhost:3000"  # the default allowed origin


def test_preflight_for_the_lead_post_is_allowed_from_the_web_origin(api: Api) -> None:
    owner, business = setup(api, "Acme")
    key = enable(api, owner, business)
    response = api.client.options(
        f"/public/forms/{key}/leads",
        headers={
            "Origin": WEB,
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "content-type",
        },
    )
    assert response.status_code == 200
    assert response.headers["Access-Control-Allow-Origin"] == WEB
    assert "POST" in response.headers["Access-Control-Allow-Methods"]
    assert "Access-Control-Allow-Credentials" not in response.headers  # visitors send no cookies


def test_the_browser_can_read_a_429_retry_after_and_the_form_response(api: Api) -> None:
    owner, business = setup(api, "Acme")
    key = enable(api, owner, business)
    response = api.client.get(f"/public/forms/{key}", headers={"Origin": WEB})
    assert response.status_code == 200
    assert response.headers["Access-Control-Allow-Origin"] == WEB
    assert "Retry-After" in response.headers["Access-Control-Expose-Headers"]


def test_other_origins_get_no_access_to_the_public_routes(api: Api) -> None:
    owner, business = setup(api, "Acme")
    key = enable(api, owner, business)
    response = api.client.get(f"/public/forms/{key}", headers={"Origin": "https://evil.example"})
    assert "Access-Control-Allow-Origin" not in response.headers
