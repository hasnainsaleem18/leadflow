"""Board tests (leads grouped by stage), run against the in-memory fake and, when configured,
Postgres."""

# The imported `api` fixture is reused as a parameter name, which is how pytest works.
# ruff: noqa: F811

from typing import Any
from uuid import UUID, uuid4

import pytest

from app.leads import DEFAULT_BOARD_PER_STAGE, MAX_BOARD_PER_STAGE, STAGES
from tests.test_businesses import Api, api  # noqa: F401  (shared fixture)
from tests.test_lead_capture import live
from tests.test_lead_stages import add_lead, lead_id, move


def board(api: Api, user: UUID, business: UUID, query: str = "") -> Any:
    return api.call(user, "GET", f"/businesses/{business}/leads/board{query}")


def column(body: Any, stage: str) -> Any:
    return next(c for c in body["columns"] if c["stage"] == stage)


def test_an_empty_business_still_has_every_column_in_pipeline_order(api: Api) -> None:
    owner, business, _ = live(api)
    response = board(api, owner, business)
    assert response.status_code == 200, response.text
    columns = response.json()["columns"]
    assert [c["stage"] for c in columns] == list(STAGES)
    assert all(c["total"] == 0 and c["items"] == [] and c["has_more"] is False for c in columns)


def test_leads_are_grouped_by_their_stage(api: Api) -> None:
    owner, business, key = live(api)
    for name in ["Ann", "Ben", "Cat", "Dee"]:
        add_lead(api, key, name)
    move(api, owner, business, lead_id(api, owner, business, "Ben"), "contacted")
    move(api, owner, business, lead_id(api, owner, business, "Cat"), "won")
    move(api, owner, business, lead_id(api, owner, business, "Dee"), "contacted")

    body = board(api, owner, business).json()
    names = {c["stage"]: sorted(x["name"] for x in c["items"]) for c in body["columns"]}
    assert names == {
        "new": ["Ann"],
        "contacted": ["Ben", "Dee"],
        "qualified": [],
        "proposal": [],
        "won": ["Cat"],
        "lost": [],
    }
    assert [c["total"] for c in body["columns"]] == [1, 2, 0, 0, 1, 0]
    # Cards carry the same fields as the list API, so the page needs no second request.
    assert column(body, "won")["items"][0] == next(
        x
        for x in api.call(owner, "GET", f"/businesses/{business}/leads").json()["items"]
        if x["name"] == "Cat"
    )


def test_each_column_lists_the_newest_arrivals_first(api: Api) -> None:
    owner, business, key = live(api)
    for name in ["Ann", "Ben", "Cat"]:
        add_lead(api, key, name)
    for name in ["Cat", "Ann", "Ben"]:  # arrival order in "contacted"
        move(api, owner, business, lead_id(api, owner, business, name), "contacted")
    items = column(board(api, owner, business).json(), "contacted")["items"]
    assert [x["name"] for x in items] == ["Ben", "Ann", "Cat"]


def test_a_column_is_capped_but_its_total_is_not(api: Api) -> None:
    owner, business, key = live(api)
    for index in range(5):
        add_lead(api, key, f"Lead{index}")
    body = board(api, owner, business, "?per_stage=2").json()
    new = column(body, "new")
    assert new["total"] == 5 and len(new["items"]) == 2 and new["has_more"] is True
    again = board(api, owner, business, "?per_stage=5").json()
    assert column(again, "new")["has_more"] is False and len(column(again, "new")["items"]) == 5


def test_the_cap_applies_to_each_column_separately(api: Api) -> None:
    owner, business, key = live(api)
    for index in range(4):
        add_lead(api, key, f"Lead{index}")
    for index in range(2):
        move(api, owner, business, lead_id(api, owner, business, f"Lead{index}"), "qualified")
    body = board(api, owner, business, "?per_stage=1").json()
    assert [len(c["items"]) for c in body["columns"]] == [1, 0, 1, 0, 0, 0]
    assert [c["total"] for c in body["columns"]] == [2, 0, 2, 0, 0, 0]


def test_the_default_cap_is_applied(api: Api) -> None:
    owner, business, key = live(api)
    for index in range(DEFAULT_BOARD_PER_STAGE + 3):
        add_lead(api, key, f"Lead{index}")
    new = column(board(api, owner, business).json(), "new")
    assert len(new["items"]) == DEFAULT_BOARD_PER_STAGE
    assert new["total"] == DEFAULT_BOARD_PER_STAGE + 3 and new["has_more"] is True


@pytest.mark.parametrize(
    "query",
    ["?per_stage=0", "?per_stage=-1", f"?per_stage={MAX_BOARD_PER_STAGE + 1}", "?per_stage=x"],
)
def test_a_bad_cap_is_a_validation_error(api: Api, query: str) -> None:
    owner, business, _ = live(api)
    response = board(api, owner, business, query)
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "validation_error"


def test_board_shows_only_this_businesss_leads(api: Api) -> None:
    owner, business, key = live(api)
    add_lead(api, key, "Mine")
    other_owner, other, other_key = live(api, "Other")
    add_lead(api, other_key, "Theirs")
    mine = column(board(api, owner, business).json(), "new")
    theirs = column(board(api, other_owner, other).json(), "new")
    assert [x["name"] for x in mine["items"]] == ["Mine"] and mine["total"] == 1
    assert [x["name"] for x in theirs["items"]] == ["Theirs"] and theirs["total"] == 1


def test_an_outsider_gets_a_404_not_an_empty_board(api: Api) -> None:
    _, business, key = live(api)
    add_lead(api, key, "Sam")
    outsider = api.user()
    api.create(outsider, "Elsewhere")
    assert board(api, outsider, business).status_code == 404
    assert board(api, outsider, uuid4()).status_code == 404


def test_a_member_can_read_the_board_and_a_removed_member_cannot(api: Api) -> None:
    owner, business, key = live(api)
    add_lead(api, key, "Sam")
    teammate = api.add_member(business)
    assert column(board(api, teammate, business).json(), "new")["total"] == 1
    api.call(owner, "DELETE", f"/businesses/{business}/members/{teammate}")
    assert board(api, teammate, business).status_code == 404


def test_board_requires_sign_in(api: Api) -> None:
    response = api.client.get(f"/businesses/{uuid4()}/leads/board")
    assert response.status_code == 401
    assert response.json()["error"]["code"] == "unauthorized"


def test_the_board_route_does_not_swallow_lead_routes(api: Api) -> None:
    """`board` is a path of its own; a lead id still reaches the stage routes."""
    owner, business, key = live(api)
    add_lead(api, key, "Sam")
    lead = lead_id(api, owner, business)
    assert move(api, owner, business, lead, "won").status_code == 200
    assert column(board(api, owner, business).json(), "won")["items"][0]["id"] == str(lead)
