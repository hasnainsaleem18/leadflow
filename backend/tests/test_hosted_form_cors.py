"""Public capture routes answer to any website (hosted page, embeds, a business's own page);
signed-in routes keep the explicit origin list."""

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
    assert response.status_code == 204
    assert response.headers["Access-Control-Allow-Origin"] == "*"
    assert "POST" in response.headers["Access-Control-Allow-Methods"]
    assert "Access-Control-Allow-Credentials" not in response.headers  # visitors send no cookies


def test_the_browser_can_read_a_429_retry_after_and_the_form_response(api: Api) -> None:
    owner, business = setup(api, "Acme")
    key = enable(api, owner, business)
    response = api.client.get(f"/public/forms/{key}", headers={"Origin": WEB})
    assert response.status_code == 200
    assert response.headers["Access-Control-Allow-Origin"] == "*"
    assert "Retry-After" in response.headers["Access-Control-Expose-Headers"]


def test_any_website_may_use_the_public_routes(api: Api) -> None:
    owner, business = setup(api, "Acme")
    key = enable(api, owner, business)
    other = "https://customer-site.example"
    read = api.client.get(f"/public/forms/{key}", headers={"Origin": other})
    assert read.status_code == 200
    assert read.headers.get_list("Access-Control-Allow-Origin") == ["*"]
    assert "Retry-After" in read.headers["Access-Control-Expose-Headers"]
    assert "Access-Control-Allow-Credentials" not in read.headers
    post = api.client.post(
        f"/public/forms/{key}/leads",
        json={"name": "Sam", "email": "sam@example.com"},
        headers={"Origin": other},
    )
    assert post.status_code == 201
    assert post.headers.get_list("Access-Control-Allow-Origin") == ["*"]


def test_preflight_from_any_website_is_answered_without_touching_the_form(api: Api) -> None:
    response = api.client.options(
        "/public/forms/lf_" + "a" * 32 + "/leads",
        headers={
            "Origin": "https://customer-site.example",
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "content-type",
        },
    )
    assert response.status_code == 204
    assert response.headers["Access-Control-Allow-Origin"] == "*"
    assert response.headers["Access-Control-Allow-Methods"] == "GET, POST, OPTIONS"
    assert response.headers["Access-Control-Allow-Headers"] == "Content-Type"
    assert "Access-Control-Allow-Credentials" not in response.headers


def test_errors_on_public_routes_are_readable_by_any_website(api: Api) -> None:
    # A page that cannot read the 404 or 422 could not tell its visitor what went wrong.
    response = api.client.post(
        "/public/forms/lf_" + "a" * 32 + "/leads",
        json={"name": "Sam", "email": "sam@example.com"},
        headers={"Origin": "https://customer-site.example"},
    )
    assert response.status_code == 404
    assert response.headers.get_list("Access-Control-Allow-Origin") == ["*"]


def test_signed_in_routes_still_allow_only_the_listed_origins(api: Api) -> None:
    owner, business = setup(api, "Acme")
    path = f"/businesses/{business}/form"
    evil = api.call(owner, "GET", path, headers={"Origin": "https://evil.example"})
    assert "Access-Control-Allow-Origin" not in evil.headers
    ok = api.call(owner, "GET", path, headers={"Origin": WEB})
    assert ok.headers["Access-Control-Allow-Origin"] == WEB
    preflight = api.client.options(
        path,
        headers={"Origin": "https://evil.example", "Access-Control-Request-Method": "PATCH"},
    )
    assert "Access-Control-Allow-Origin" not in preflight.headers


def test_a_look_alike_path_is_not_treated_as_public(api: Api) -> None:
    response = api.client.get("/publicity", headers={"Origin": "https://evil.example"})
    assert "Access-Control-Allow-Origin" not in response.headers
