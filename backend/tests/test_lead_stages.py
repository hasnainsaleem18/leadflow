"""Pipeline stage tests, run against the in-memory fake and (when configured) Postgres."""

# The imported `api` fixture is reused as a parameter name, which is how pytest works.
# ruff: noqa: F811

from typing import Any
from uuid import UUID, uuid4

import pytest

from app.forms import NewLead
from app.leads import MAX_STAGE_HISTORY, STAGES
from tests.test_businesses import Api, api  # noqa: F401  (shared fixture)
from tests.test_lead_capture import live


def add_lead(api: Api, key: str, name: str = "Sam") -> None:
    """Through the store, so the public route's per-address rate limit does not get in the way."""
    email = f"{name.lower()}@example.com"
    api.store.submit_lead(key, NewLead(name=name, email=email))  # type: ignore[attr-defined]


def lead_id(api: Api, user: UUID, business: UUID, name: str = "Sam") -> UUID:
    listed = api.call(user, "GET", f"/businesses/{business}/leads").json()["items"]
    return UUID(next(x["id"] for x in listed if x["name"] == name))


def move(api: Api, user: UUID, business: UUID, lead: UUID, stage: Any) -> Any:
    return api.call(
        user, "PATCH", f"/businesses/{business}/leads/{lead}/stage", json={"stage": stage}
    )


def history(api: Api, user: UUID, business: UUID, lead: UUID) -> Any:
    return api.call(user, "GET", f"/businesses/{business}/leads/{lead}/stage-history")


def setup_lead(api: Api, name: str = "Sam") -> tuple[UUID, UUID, UUID, str]:
    owner, business, key = live(api)
    add_lead(api, key, name)
    return owner, business, lead_id(api, owner, business, name), key


def test_the_stages_are_a_fixed_ordered_pipeline() -> None:
    assert STAGES == ("new", "contacted", "qualified", "proposal", "won", "lost")


def test_a_new_lead_starts_in_new_with_no_history(api: Api) -> None:
    owner, business, lead, _ = setup_lead(api)
    (item,) = api.call(owner, "GET", f"/businesses/{business}/leads").json()["items"]
    assert item["stage"] == "new"
    assert item["stage_changed_at"] == item["created_at"]
    assert history(api, owner, business, lead).json() == []


def test_a_visitor_cannot_choose_the_stage(api: Api) -> None:
    owner, business, key = live(api)
    body = {"name": "Sam", "email": "sam@example.com", "stage": "won"}
    assert api.client.post(f"/public/forms/{key}/leads", json=body).status_code == 422
    assert api.leads(business) == []


def test_moving_a_lead_changes_its_stage_everywhere(api: Api) -> None:
    owner, business, lead, _ = setup_lead(api)
    before = api.call(owner, "GET", f"/businesses/{business}/leads").json()["items"][0]
    response = move(api, owner, business, lead, "contacted")
    assert response.status_code == 200, response.text
    moved = response.json()
    assert moved["id"] == str(lead) and moved["stage"] == "contacted"
    assert moved["name"] == "Sam" and moved["email"] == "sam@example.com"
    assert moved["stage_changed_at"] > before["stage_changed_at"]
    assert moved["created_at"] == before["created_at"]
    listed = api.call(owner, "GET", f"/businesses/{business}/leads").json()["items"][0]
    assert listed == moved
    assert api.leads(business)[0]["stage"] == "contacted"


def test_every_change_is_recorded_with_who_and_when_newest_first(api: Api) -> None:
    owner, business, lead, _ = setup_lead(api)
    teammate = api.add_member(business)
    assert move(api, owner, business, lead, "contacted").status_code == 200
    assert move(api, teammate, business, lead, "qualified").status_code == 200
    assert move(api, owner, business, lead, "lost").status_code == 200

    changes = history(api, teammate, business, lead).json()
    assert [(c["from_stage"], c["to_stage"]) for c in changes] == [
        ("qualified", "lost"),
        ("contacted", "qualified"),
        ("new", "contacted"),
    ]
    assert [c["changed_by"] for c in changes] == [str(owner), str(teammate), str(owner)]
    assert all(c["lead_id"] == str(lead) for c in changes)
    times = [c["changed_at"] for c in changes]
    assert times == sorted(times, reverse=True)
    assert set(changes[0]) == {
        "id",
        "lead_id",
        "from_stage",
        "to_stage",
        "changed_by",
        "changed_at",
    }
    current = api.call(owner, "GET", f"/businesses/{business}/leads").json()["items"][0]
    assert current["stage"] == "lost" and current["stage_changed_at"] == changes[0]["changed_at"]


def test_a_lead_can_go_back_to_any_stage(api: Api) -> None:
    owner, business, lead, _ = setup_lead(api)
    for stage in ["won", "new", "proposal", "lost", "contacted"]:
        assert move(api, owner, business, lead, stage).json()["stage"] == stage
    assert len(history(api, owner, business, lead).json()) == 5


def test_moving_to_the_current_stage_records_nothing(api: Api) -> None:
    owner, business, lead, _ = setup_lead(api)
    first = move(api, owner, business, lead, "new")
    assert first.status_code == 200 and first.json()["stage"] == "new"
    assert history(api, owner, business, lead).json() == []
    move(api, owner, business, lead, "won")
    again = move(api, owner, business, lead, "won")
    assert (
        again.json()["stage_changed_at"]
        == move(api, owner, business, lead, "won").json()["stage_changed_at"]
    )
    assert len(history(api, owner, business, lead).json()) == 1


@pytest.mark.parametrize(
    "body",
    [
        {"stage": "archived"},
        {"stage": "WON"},
        {"stage": ""},
        {"stage": None},
        {"stage": 3},
        {"stage": ["won"]},
        {},
        {"stage": "won", "business_id": str(uuid4())},
        {"stage": "won", "extra": 1},
    ],
)
def test_bad_bodies_are_refused_and_change_nothing(api: Api, body: Any) -> None:
    owner, business, lead, _ = setup_lead(api)
    response = api.call(owner, "PATCH", f"/businesses/{business}/leads/{lead}/stage", json=body)
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "validation_error"
    assert api.leads(business)[0]["stage"] == "new"
    assert history(api, owner, business, lead).json() == []


def test_a_malformed_lead_id_is_a_validation_error(api: Api) -> None:
    owner, business, _, _ = setup_lead(api)
    url = f"/businesses/{business}/leads/not-a-uuid"
    patch = api.call(owner, "PATCH", f"{url}/stage", json={"stage": "won"})
    assert patch.status_code == 422
    assert api.call(owner, "GET", f"{url}/stage-history").status_code == 422


def test_an_unknown_lead_is_a_404_on_both_routes(api: Api) -> None:
    owner, business, _, _ = setup_lead(api)
    ghost = uuid4()
    assert move(api, owner, business, ghost, "won").status_code == 404
    assert history(api, owner, business, ghost).status_code == 404


def test_an_outsider_cannot_move_or_read_another_businesss_lead(api: Api) -> None:
    owner, business, lead, _ = setup_lead(api)
    outsider = api.user()
    api.create(outsider, "Other")
    assert move(api, outsider, business, lead, "won").status_code == 404
    assert history(api, outsider, business, lead).status_code == 404
    assert api.leads(business)[0]["stage"] == "new"


def test_a_lead_id_from_another_business_does_not_work_through_your_own(api: Api) -> None:
    """Being a member of one business gives no reach into another's leads."""
    alice, acme, acme_lead, _ = setup_lead(api, "Sam")
    bob = api.user()
    bobs = api.create(bob, "Bobs")
    assert move(api, bob, bobs, acme_lead, "won").status_code == 404
    assert history(api, bob, bobs, acme_lead).status_code == 404
    assert api.leads(acme)[0]["stage"] == "new"
    assert history(api, alice, acme, acme_lead).json() == []


def test_moving_leaves_other_leads_alone(api: Api) -> None:
    owner, business, key = live(api)
    for name in ["Ann", "Ben", "Cat"]:
        add_lead(api, key, name)
    ben = lead_id(api, owner, business, "Ben")
    move(api, owner, business, ben, "won")
    stages = {x["name"]: x["stage"] for x in api.leads(business)}
    assert stages == {"Ann": "new", "Ben": "won", "Cat": "new"}


def test_a_removed_member_can_no_longer_move_leads(api: Api) -> None:
    owner, business, lead, _ = setup_lead(api)
    teammate = api.add_member(business)
    assert move(api, teammate, business, lead, "contacted").status_code == 200
    api.call(owner, "DELETE", f"/businesses/{business}/members/{teammate}")
    assert move(api, teammate, business, lead, "won").status_code == 404
    assert history(api, teammate, business, lead).status_code == 404
    assert api.leads(business)[0]["stage"] == "contacted"


def test_history_is_capped_to_the_latest_changes(api: Api) -> None:
    owner, business, lead, _ = setup_lead(api)
    for i in range(MAX_STAGE_HISTORY + 2):
        move(api, owner, business, lead, "contacted" if i % 2 == 0 else "new")
    changes = history(api, owner, business, lead).json()
    assert len(changes) == MAX_STAGE_HISTORY
    assert changes[0]["to_stage"] == "new"  # the newest change is first


def test_stage_routes_need_a_sign_in(api: Api) -> None:
    owner, business, lead, _ = setup_lead(api)
    base = f"/businesses/{business}/leads/{lead}"
    assert api.client.patch(f"{base}/stage", json={"stage": "won"}).status_code == 401
    assert api.client.get(f"{base}/stage-history").status_code == 401
    assert api.leads(business)[0]["stage"] == "new"
