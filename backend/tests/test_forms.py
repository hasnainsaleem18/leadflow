"""Capture form API tests, run against the in-memory fake and (when configured) Postgres."""

# The imported `api` fixture is reused as a parameter name, which is how pytest works.
# ruff: noqa: F811

import re
from typing import Any
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from tests.test_auth import settings, token
from tests.test_businesses import Api, api  # noqa: F401  (shared fixture)


def setup(api: Api, name: str = "Acme") -> tuple[UUID, UUID]:
    owner = api.user()
    return owner, api.create(owner, name)


def path(business: UUID) -> str:
    return f"/businesses/{business}/form"


def form(api: Api, user: UUID, business: UUID) -> dict[str, Any]:
    response = api.call(user, "GET", path(business))
    assert response.status_code == 200, response.text
    result: dict[str, Any] = response.json()
    return result


def enable(api: Api, owner: UUID, business: UUID) -> str:
    response = api.call(owner, "PATCH", path(business), json={"enabled": True})
    assert response.status_code == 200, response.text
    key: str = response.json()["public_key"]
    return key


def visit(api: Api, key: str) -> Any:
    return api.client.get(f"/public/forms/{key}")  # no sign-in


def test_new_business_has_a_form_that_is_switched_off(api: Api) -> None:
    owner, business = setup(api)
    created = form(api, owner, business)
    assert re.fullmatch(r"lf_[0-9a-f]{32}", created["public_key"])
    assert (created["heading"], created["enabled"]) == ("Contact us", False)
    assert visit(api, created["public_key"]).status_code == 404


def test_each_business_gets_its_own_key(api: Api) -> None:
    owner, first = setup(api)
    second = api.create(owner, "Second")
    assert form(api, owner, first)["public_key"] != form(api, owner, second)["public_key"]


def test_visitor_sees_only_the_name_and_heading(api: Api) -> None:
    owner, business = setup(api, "Acme Plumbing")
    api.call(owner, "PATCH", path(business), json={"heading": "  Get a quote  "})
    response = visit(api, enable(api, owner, business))
    assert response.status_code == 200
    assert response.json() == {
        "business_name": "Acme Plumbing",
        "heading": "Get a quote",
        "consent": None,
    }
    assert response.headers["Cache-Control"] == "no-store"


def test_changing_one_field_leaves_the_other(api: Api) -> None:
    owner, business = setup(api)
    enable(api, owner, business)
    changed = api.call(owner, "PATCH", path(business), json={"heading": "Hello"}).json()
    assert (changed["heading"], changed["enabled"]) == ("Hello", True)
    off = api.call(owner, "PATCH", path(business), json={"enabled": False}).json()
    assert (off["heading"], off["enabled"]) == ("Hello", False)
    assert visit(api, off["public_key"]).status_code == 404


def test_rotating_replaces_the_key_at_once(api: Api) -> None:
    owner, business = setup(api)
    old = enable(api, owner, business)
    response = api.call(owner, "POST", f"{path(business)}/rotate-key")
    assert response.status_code == 200
    new = response.json()["public_key"]
    assert new != old and response.json()["enabled"] is True
    assert visit(api, old).status_code == 404
    assert visit(api, new).status_code == 200
    assert form(api, owner, business)["public_key"] == new


def test_members_can_read_but_not_change(api: Api) -> None:
    owner, business = setup(api)
    key = enable(api, owner, business)
    member = api.add_member(business)
    assert form(api, member, business)["public_key"] == key
    assert api.call(member, "PATCH", path(business), json={"enabled": False}).status_code == 403
    assert api.call(member, "POST", f"{path(business)}/rotate-key").status_code == 403
    assert visit(api, key).status_code == 200


def test_outsiders_cannot_see_or_change_a_form(api: Api) -> None:
    owner, business = setup(api)
    key = enable(api, owner, business)
    rival, _ = setup(api, "Rival")
    for user in (rival, api.user()):
        assert api.call(user, "GET", path(business)).status_code == 404
        assert api.call(user, "PATCH", path(business), json={"enabled": False}).status_code == 404
        assert api.call(user, "POST", f"{path(business)}/rotate-key").status_code == 404
    assert form(api, owner, business)["public_key"] == key


def test_management_needs_sign_in(api: Api) -> None:
    _, business = setup(api)
    assert api.client.get(path(business)).status_code == 401
    assert api.client.patch(path(business), json={"enabled": True}).status_code == 401
    assert api.client.post(f"{path(business)}/rotate-key").status_code == 401


@pytest.mark.parametrize(
    "body",
    [
        {},
        {"heading": ""},
        {"heading": "   "},
        {"heading": "x" * 121},
        {"heading": "a\x00b"},
        {"heading": None},
        {"enabled": None},
        {"enabled": "yes"},
        {"enabled": 1},
        {"public_key": "lf_" + "0" * 32},
        {"enabled": True, "public_key": "lf_" + "0" * 32},
    ],
)
def test_bad_updates_are_rejected(api: Api, body: dict[str, Any]) -> None:
    owner, business = setup(api)
    before = form(api, owner, business)
    assert api.call(owner, "PATCH", path(business), json=body).status_code == 422
    assert form(api, owner, business) == before


@pytest.mark.parametrize(
    "key", ["x", "lf_" + "g" * 32, "lf_" + "A" * 32, "lf_" + uuid4().hex, "lf_%00", "a" * 500]
)
def test_unknown_and_malformed_keys_look_the_same(api: Api, key: str) -> None:
    response = visit(api, key)
    assert response.status_code == 404
    assert response.json()["error"]["code"] == "form_not_found"


def test_unconfigured_database_gives_503() -> None:
    client = TestClient(create_app(settings()))
    assert client.get(f"/public/forms/lf_{uuid4().hex}").status_code == 503
    headers = {"Authorization": f"Bearer {token()}"}
    assert client.get(f"/businesses/{uuid4()}/form", headers=headers).status_code == 503
