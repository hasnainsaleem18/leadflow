"""Invite API tests, run against the in-memory fake and (when configured) Postgres."""

# The imported `api` fixture is reused as a parameter name, which is how pytest works.
# ruff: noqa: F811

from typing import Any
from uuid import UUID, uuid4

import pytest

from tests.test_auth import token
from tests.test_businesses import Api, api  # noqa: F401  (shared fixture)

EMAIL = "sam@example.com"


def invite(
    api: Api, owner: UUID, business: UUID, email: str = EMAIL, role: str = "member"
) -> dict[str, Any]:
    body = {"email": email, "role": role}
    response = api.call(owner, "POST", f"/businesses/{business}/invites", json=body)
    assert response.status_code == 201, response.text
    result: dict[str, Any] = response.json()
    return result


def accept(api: Api, user: UUID, code: str, email: str | None = EMAIL) -> Any:
    headers = {"Authorization": f"Bearer {token(sub=str(user), email=email)}"}
    return api.client.post("/invites/accept", json={"code": code}, headers=headers)


def setup(api: Api) -> tuple[UUID, UUID]:
    owner = api.user()
    return owner, api.create(owner, "Acme")


def test_invited_person_joins_with_the_invited_role(api: Api) -> None:
    owner, business = setup(api)
    issued = invite(api, owner, business, email="  Sam@Example.COM ")
    assert issued["email"] == EMAIL and issued["role"] == "member"

    newcomer = api.user()
    joined = accept(api, newcomer, issued["code"], email="SAM@example.com")

    assert joined.status_code == 200
    assert (joined.json()["id"], joined.json()["role"]) == (str(business), "member")
    assert api.call(owner, "GET", f"/businesses/{business}/invites").json() == []


def test_code_is_only_shown_when_created(api: Api) -> None:
    owner, business = setup(api)
    response = api.call(owner, "POST", f"/businesses/{business}/invites", json={"email": EMAIL})
    assert response.headers["Cache-Control"] == "no-store"
    listed = api.call(owner, "GET", f"/businesses/{business}/invites").json()
    assert [i["email"] for i in listed] == [EMAIL]
    assert "code" not in listed[0] and "token_hash" not in listed[0]


@pytest.mark.parametrize("email", ["eve@example.com", None])
def test_code_alone_is_not_enough(api: Api, email: str | None) -> None:
    owner, business = setup(api)
    code = invite(api, owner, business)["code"]
    thief = api.user()

    refused = accept(api, thief, code, email=email)

    assert refused.status_code == 404
    assert refused.json()["error"]["code"] == "invite_invalid"
    assert api.call(thief, "GET", "/businesses").json() == []
    assert accept(api, api.user(), code).status_code == 200  # still good for the right person


def test_code_works_once(api: Api) -> None:
    owner, business = setup(api)
    code = invite(api, owner, business)["code"]
    first = api.user()
    assert accept(api, first, code).status_code == 200
    assert accept(api, api.user(), code).status_code == 404
    api.call(owner, "DELETE", f"/businesses/{business}/members/{first}")
    assert accept(api, first, code).status_code == 404


def test_revoked_and_replaced_codes_stop_working(api: Api) -> None:
    owner, business = setup(api)
    path = f"/businesses/{business}/invites"
    old = invite(api, owner, business)
    new = invite(api, owner, business)
    assert [i["id"] for i in api.call(owner, "GET", path).json()] == [new["id"]]
    assert accept(api, api.user(), old["code"]).status_code == 404

    assert api.call(owner, "DELETE", f"{path}/{new['id']}").status_code == 204
    assert api.call(owner, "DELETE", f"{path}/{new['id']}").status_code == 404
    assert accept(api, api.user(), new["code"]).status_code == 404


def test_only_owners_manage_invites(api: Api) -> None:
    owner, business = setup(api)
    issued = invite(api, owner, business)
    member, outsider = api.add_member(business), api.user()
    path = f"/businesses/{business}/invites"
    for user, expected in ((member, 403), (outsider, 404)):
        body = {"email": "x@example.com", "role": "owner"}
        assert api.call(user, "POST", path, json=body).status_code == expected
        assert api.call(user, "GET", path).status_code == expected
        assert api.call(user, "DELETE", f"{path}/{issued['id']}").status_code == expected


def test_invite_cannot_be_revoked_through_another_business(api: Api) -> None:
    owner, business = setup(api)
    issued = invite(api, owner, business)
    rival = api.user()
    theirs = api.create(rival, "Rival")
    response = api.call(rival, "DELETE", f"/businesses/{theirs}/invites/{issued['id']}")
    assert response.status_code == 404
    assert accept(api, api.user(), issued["code"]).status_code == 200


@pytest.mark.parametrize("how", ["demoted", "removed"])
def test_former_owners_invites_die_with_their_ownership(api: Api, how: str) -> None:
    owner, business = setup(api)
    second = api.add_member(business, "owner")
    code = invite(api, second, business, role="owner")["code"]
    path = f"/businesses/{business}/members/{second}"
    if how == "demoted":
        assert api.call(owner, "PATCH", path, json={"role": "member"}).status_code == 200
    else:
        assert api.call(owner, "DELETE", path).status_code == 204
    assert accept(api, api.user(), code).status_code == 404


def test_accepting_never_changes_an_existing_members_role(api: Api) -> None:
    owner, business = setup(api)
    code = invite(api, owner, business, role="member")["code"]
    joined = accept(api, owner, code)
    assert joined.status_code == 200 and joined.json()["role"] == "owner"


def test_owner_invite_makes_an_owner(api: Api) -> None:
    owner, business = setup(api)
    code = invite(api, owner, business, role="owner")["code"]
    assert accept(api, api.user(), code).json()["role"] == "owner"


@pytest.mark.parametrize(
    "body",
    [
        {},
        {"email": "not-an-email"},
        {"email": "a@b"},
        {"email": "a b@example.com"},
        {"email": "a\x00@example.com"},
        {"email": "é@example.com"},
        {"email": "a" * 250 + "@example.com"},
        {"email": EMAIL, "role": "admin"},
    ],
)
def test_bad_invites_are_rejected(api: Api, body: dict[str, str]) -> None:
    owner, business = setup(api)
    response = api.call(owner, "POST", f"/businesses/{business}/invites", json=body)
    assert response.status_code == 422


@pytest.mark.parametrize("code", ["", "short", "x" * 101, "has spaces in it " * 3])
def test_malformed_codes_are_rejected(api: Api, code: str) -> None:
    assert accept(api, api.user(), code).status_code == 422


def test_unknown_code_and_missing_sign_in(api: Api) -> None:
    assert accept(api, api.user(), uuid4().hex).status_code == 404
    assert api.client.post("/invites/accept", json={"code": uuid4().hex}).status_code == 401
