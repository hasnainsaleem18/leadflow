"""Reading a single lead, run against the in-memory fake and (when configured) Postgres."""

# The imported `api` fixture is reused as a parameter name, which is how pytest works.
# ruff: noqa: F811

from typing import Any
from uuid import UUID, uuid4

from tests.test_businesses import Api, api  # noqa: F401  (shared fixture)
from tests.test_lead_stages import move, setup_lead


def get(api: Api, user: UUID, business: UUID, lead: Any) -> Any:
    return api.call(user, "GET", f"/businesses/{business}/leads/{lead}")


def test_a_member_reads_the_full_lead(api: Api) -> None:
    owner, business, lead, _ = setup_lead(api)
    teammate = api.add_member(business)
    response = get(api, teammate, business, lead)
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["id"] == str(lead) and body["name"] == "Sam"
    assert body["email"] == "sam@example.com" and body["stage"] == "new"
    listed = api.call(owner, "GET", f"/businesses/{business}/leads").json()["items"][0]
    assert body == listed


def test_the_lead_reflects_a_stage_move(api: Api) -> None:
    owner, business, lead, _ = setup_lead(api)
    moved = move(api, owner, business, lead, "qualified").json()
    assert get(api, owner, business, lead).json() == moved


def test_unknown_lead_is_404_and_bad_id_is_422(api: Api) -> None:
    owner, business, _, _ = setup_lead(api)
    missing = get(api, owner, business, uuid4())
    assert missing.status_code == 404
    assert get(api, owner, business, "not-a-uuid").status_code == 422


def test_outsiders_and_other_businesses_get_404(api: Api) -> None:
    alice, acme, acme_lead, _ = setup_lead(api)
    outsider = api.user()
    assert get(api, outsider, acme, acme_lead).status_code == 404
    bob = api.user()
    bobs = api.create(bob, "Bobs")
    # a lead id from another business does not work through your own business
    assert get(api, bob, bobs, acme_lead).status_code == 404
    assert get(api, bob, acme, acme_lead).status_code == 404


def test_signing_in_is_required(api: Api) -> None:
    _, business, lead, _ = setup_lead(api)
    assert api.client.get(f"/businesses/{business}/leads/{lead}").status_code == 401


def test_the_board_route_is_not_mistaken_for_a_lead_id(api: Api) -> None:
    owner, business, _, _ = setup_lead(api)
    assert api.call(owner, "GET", f"/businesses/{business}/leads/board").status_code == 200


def test_a_removed_member_can_no_longer_read_the_lead(api: Api) -> None:
    owner, business, lead, _ = setup_lead(api)
    teammate = api.add_member(business)
    assert get(api, teammate, business, lead).status_code == 200
    api.call(owner, "DELETE", f"/businesses/{business}/members/{teammate}")
    assert get(api, teammate, business, lead).status_code == 404
