"""Public lead capture tests, run against the in-memory fake and (when configured) Postgres."""

# The imported `api` fixture is reused as a parameter name, which is how pytest works.
# ruff: noqa: F811

from typing import Any
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from tests.test_auth import settings
from tests.test_businesses import Api, api  # noqa: F401  (shared fixture)
from tests.test_forms import enable, path, setup

GOOD = {"name": "Sam Rivera", "email": "sam@example.com"}


def submit(api: Api, key: str, body: Any = None, **kw: Any) -> Any:
    return api.client.post(f"/public/forms/{key}/leads", json=GOOD if body is None else body, **kw)


def live(api: Api, name: str = "Acme") -> tuple[UUID, UUID, str]:
    owner, business = setup(api, name)
    return owner, business, enable(api, owner, business)


def test_visitor_submits_a_lead_without_signing_in(api: Api) -> None:
    _, business, key = live(api)
    body = {
        "name": "  Sam Rivera ",
        "email": " Sam@Example.COM ",
        "phone": "+44 20 7946 0958",
        "company": "Rivera Ltd",
        "message": "Need a quote\nfor two bathrooms.",
    }
    response = submit(api, key, body)
    assert response.status_code == 201
    assert response.json() == {"received": True}  # no id comes back
    assert response.headers["Cache-Control"] == "no-store"
    (lead,) = api.leads(business)
    assert (lead["name"], lead["email"], lead["source"]) == (
        "Sam Rivera",
        "sam@example.com",
        "form",
    )
    assert lead["phone"] == "+44 20 7946 0958"
    assert lead["message"] == "Need a quote\nfor two bathrooms."


def test_phone_alone_is_enough_and_optional_text_may_be_blank(api: Api) -> None:
    _, business, key = live(api)
    assert submit(api, key, {"name": "Pat", "phone": "07700 900123", "message": "", "company": ""})
    (lead,) = api.leads(business)
    assert (lead["email"], lead["company"], lead["message"]) == (None, None, None)


def test_leads_land_only_in_the_keyed_business(api: Api) -> None:
    owner, first, key_a = live(api, "First")
    second = api.create(owner, "Second")
    key_b = enable(api, owner, second)
    submit(api, key_a, {"name": "A", "email": "a@example.com"})
    submit(api, key_b, {"name": "B", "email": "b@example.com"})
    assert [x["name"] for x in api.leads(first)] == ["A"]
    assert [x["name"] for x in api.leads(second)] == ["B"]


def test_switched_off_rotated_and_unknown_keys_store_nothing(api: Api) -> None:
    owner, business, key = live(api)
    api.call(owner, "PATCH", path(business), json={"enabled": False})
    off = submit(api, key)
    assert off.status_code == 404 and off.json()["error"]["code"] == "form_not_found"
    api.call(owner, "PATCH", path(business), json={"enabled": True})
    api.call(owner, "POST", f"{path(business)}/rotate-key")
    assert submit(api, key).status_code == 404  # the old key
    assert submit(api, f"lf_{uuid4().hex}").status_code == 404
    assert submit(api, "nonsense").status_code == 404
    assert api.leads(business) == []


@pytest.mark.parametrize(
    "body",
    [
        {},
        {"email": "sam@example.com"},  # no name
        {"name": "Sam"},  # no way to reach them
        {"name": "", "email": "sam@example.com"},
        {"name": "   ", "email": "sam@example.com"},
        {"name": "x" * 201, "email": "sam@example.com"},
        {"name": "Sa\x00m", "email": "sam@example.com"},
        {"name": "Sam\nRivera", "email": "sam@example.com"},
        {"name": 5, "email": "sam@example.com"},
        {"name": ["Sam"], "email": "sam@example.com"},
        {"name": "Sam", "email": "not-an-email"},
        {"name": "Sam", "email": "a@b"},
        {"name": "Sam", "email": "a b@example.com"},
        {"name": "Sam", "email": "a@example.com\r\nBcc: x@example.com"},
        {"name": "Sam", "email": "a" * 250 + "@example.com"},
        {"name": "Sam", "email": ""},
        {"name": "Sam", "email": None, "phone": None},
        {"name": "Sam", "phone": "abc"},
        {"name": "Sam", "phone": "12"},
        {"name": "Sam", "phone": "1" * 50},
        {"name": "Sam", "phone": "+1; drop table leads"},
        {"name": "Sam", "phone": "+" + "1" * 40},  # 41 characters; the column holds 40
        {"name": "Sam", "email": "sa\x00m@example.com"},
        {"name": "Sam", "email": "sam@exa\x07mple.com"},
        {"name": "Sam", "email": "sam@example.com", "company": "x" * 201},
        {"name": "Sam", "email": "sam@example.com", "company": "a\tb"},
        {"name": "Sam", "email": "sam@example.com", "message": "x" * 5001},
        {"name": "Sam", "email": "sam@example.com", "message": "bell\x07"},
        {"name": "Sam", "email": "sam@example.com", "source": "api"},
        {"name": "Sam", "email": "sam@example.com", "business_id": str(uuid4())},
        {"name": "Sam", "email": "sam@example.com", "id": str(uuid4())},
        {"name": "Sam", "email": "sam@example.com", "score": 100},
        {"name": "Sam", "email": "sam@example.com", "stage": "won"},
        {"name": "Sam", "email": "sam@example.com", "website": 1},
    ],
)
def test_bad_submissions_are_rejected_and_store_nothing(api: Api, body: dict[str, Any]) -> None:
    _, business, key = live(api)
    response = submit(api, key, body)
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "validation_error"
    assert api.leads(business) == []


def test_errors_never_echo_what_was_submitted(api: Api) -> None:
    _, _, key = live(api)
    response = submit(api, key, {"name": "Sam", "email": "secret-value-9137"})
    assert "secret-value-9137" not in response.text


@pytest.mark.parametrize("content", [b"", b"{", b"[]", b"null", b'"text"', b"\xff\xfe"])
def test_non_object_bodies_are_rejected(api: Api, content: bytes) -> None:
    _, business, key = live(api)
    response = api.client.post(
        f"/public/forms/{key}/leads", content=content, headers={"Content-Type": "application/json"}
    )
    assert response.status_code == 422
    assert api.leads(business) == []


def test_form_encoded_bodies_are_refused(api: Api) -> None:
    _, business, key = live(api)
    response = api.client.post(f"/public/forms/{key}/leads", data=GOOD)
    assert response.status_code == 422
    assert api.leads(business) == []


def test_text_that_looks_like_markup_or_sql_is_stored_as_plain_text(api: Api) -> None:
    _, business, key = live(api)
    hostile = "<script>alert(1)</script>'; drop table leads; --"
    assert submit(api, key, {**GOOD, "message": hostile, "name": "<b>Sam</b>"}).status_code == 201
    (lead,) = api.leads(business)
    assert (lead["name"], lead["message"]) == ("<b>Sam</b>", hostile)


def test_submitting_never_changes_the_form_or_reveals_the_business(api: Api) -> None:
    owner, business, key = live(api)
    before = api.call(owner, "GET", path(business)).json()
    response = submit(api, key)
    assert response.text == '{"received":true}'
    assert api.call(owner, "GET", path(business)).json() == before


def test_wrong_methods_are_refused(api: Api) -> None:
    _, _, key = live(api)
    assert api.client.get(f"/public/forms/{key}/leads").status_code == 405
    assert api.client.put(f"/public/forms/{key}/leads", json=GOOD).status_code == 405


def test_unconfigured_database_gives_503() -> None:
    client = TestClient(create_app(settings()))
    response = client.post(f"/public/forms/lf_{uuid4().hex}/leads", json=GOOD)
    assert response.status_code == 503


def test_filled_honeypot_looks_successful_but_stores_nothing(api: Api) -> None:
    _, business, key = live(api)
    real = submit(api, key)
    bot = submit(api, key, {**GOOD, "website": "https://spam.example"})
    assert (bot.status_code, bot.json()) == (real.status_code, real.json())
    assert bot.headers["Cache-Control"] == "no-store"
    assert len(api.leads(business)) == 1


@pytest.mark.parametrize("value", ["", "   ", None])
def test_empty_honeypot_is_a_normal_submission(api: Api, value: str | None) -> None:
    _, business, key = live(api)
    assert submit(api, key, {**GOOD, "website": value}).status_code == 201
    (lead,) = api.leads(business)
    assert "website" not in lead


def test_honeypot_does_not_make_a_dead_key_look_alive(api: Api) -> None:
    owner, business, key = live(api)
    api.call(owner, "PATCH", path(business), json={"enabled": False})
    trap = {**GOOD, "website": "spam"}
    assert submit(api, key, trap).status_code == 404
    assert submit(api, f"lf_{uuid4().hex}", trap).status_code == 404
