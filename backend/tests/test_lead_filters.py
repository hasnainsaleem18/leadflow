"""Lead list filters (Day 21): stage, source and arrival date, with the fake and real Postgres."""

# The imported `api` fixture is reused as a parameter name, which is how pytest works.
# ruff: noqa: F811

from datetime import UTC, datetime
from typing import Any
from uuid import UUID

import pytest

from app.forms import NewLead
from tests.test_businesses import Api, api  # noqa: F401  (shared fixture)
from tests.test_lead_capture import live
from tests.test_lead_list import listing, names

# name, source, arrival time (UTC), stage
LEADS = [
    ("Ana", "form", datetime(2026, 12, 1, 0, 0, 0, tzinfo=UTC), "new"),
    ("Ben", "form", datetime(2026, 12, 10, 23, 59, 59, tzinfo=UTC), "contacted"),
    ("Cy", "import", datetime(2026, 12, 11, 0, 0, 0, tzinfo=UTC), "won"),
    ("Di", "manual", datetime(2026, 12, 20, 12, 0, 0, tzinfo=UTC), "lost"),
    ("Eve", "api", datetime(2026, 12, 25, 8, 30, 0, tzinfo=UTC), "new"),
]


def seeded(api: Api, name: str = "Acme") -> tuple[UUID, UUID]:
    owner, business, key = live(api, name)
    for who, source, arrived, stage in LEADS:
        api.store.submit_lead(  # type: ignore[attr-defined]
            key, NewLead(name=who, email=f"{who.lower()}@example.com")
        )
        lead = next(row["id"] for row in api.leads(business) if row["name"] == who)
        api.edit_lead(lead, "source", source)
        api.edit_lead(lead, "created_at", arrived)
        if stage != "new":
            path = f"/businesses/{business}/leads/{lead}/stage"
            api.call(owner, "PATCH", path, json={"stage": stage})
    return owner, business


def found(api: Api, owner: UUID, business: UUID, **params: Any) -> list[str]:
    return sorted(names(listing(api, owner, business, **params)))


def test_no_filters_keeps_everyone(api: Api) -> None:
    owner, business = seeded(api)
    assert found(api, owner, business) == ["Ana", "Ben", "Cy", "Di", "Eve"]


@pytest.mark.parametrize(
    ("params", "expected"),
    [
        ({"stage": "new"}, ["Ana", "Eve"]),
        ({"stage": ["won", "lost"]}, ["Cy", "Di"]),  # repeated parameter means either
        ({"stage": ["new", "new"]}, ["Ana", "Eve"]),  # repeats add nothing
        ({"source": "form"}, ["Ana", "Ben"]),
        ({"source": ["import", "api", "manual"]}, ["Cy", "Di", "Eve"]),
        ({"stage": "new", "source": "api"}, ["Eve"]),  # filters combine with "and"
        ({"stage": "won", "source": "form"}, []),
    ],
)
def test_stage_and_source_filters(api: Api, params: dict[str, Any], expected: list[str]) -> None:
    owner, business = seeded(api)
    assert found(api, owner, business, **params) == expected


@pytest.mark.parametrize(
    ("params", "expected"),
    [
        ({"created_from": "2026-12-11"}, ["Cy", "Di", "Eve"]),  # first day counts from midnight
        ({"created_to": "2026-12-10"}, ["Ana", "Ben"]),  # last day counts to its last second
        ({"created_from": "2026-12-10", "created_to": "2026-12-11"}, ["Ben", "Cy"]),
        ({"created_from": "2026-12-20", "created_to": "2026-12-20"}, ["Di"]),  # one day
        ({"created_from": "2027-01-01"}, []),
        ({"created_to": "2020-01-01"}, []),
    ],
)
def test_date_range_is_inclusive_in_utc(
    api: Api, params: dict[str, Any], expected: list[str]
) -> None:
    owner, business = seeded(api)
    assert found(api, owner, business, **params) == expected


def test_filters_combine_with_search_and_drive_total_paging_and_sorting(api: Api) -> None:
    owner, business = seeded(api)
    body = listing(
        api, owner, business, q="example.com", stage=["new", "lost"], page_size=2,
        sort="name", order="desc",
    ).json()  # fmt: skip
    assert body["total"] == 3 and body["has_more"] is True
    assert [x["name"] for x in body["items"]] == ["Eve", "Di"]
    second = listing(
        api, owner, business, q="example.com", stage=["new", "lost"], page_size=2, page=2,
        sort="name", order="desc",
    )  # fmt: skip
    assert names(second) == ["Ana"]
    assert found(api, owner, business, q="ana", stage="lost") == []


@pytest.mark.parametrize(
    "params",
    [
        {"stage": "archived"},
        {"stage": "NEW"},
        {"stage": ""},
        {"source": "email"},
        {"source": ["form", "bogus"]},
        {"stage": ["new", "contacted", "qualified", "proposal", "won", "lost", "new"]},
        {"created_from": "yesterday"},
        {"created_from": "2026-13-01"},
        {"created_to": "2026-02-30"},
        {"created_from": "2026-12-11", "created_to": "2026-12-10"},  # backwards
        {"created_from": "x" * 5000},
    ],
)
def test_bad_filters_are_rejected(api: Api, params: dict[str, Any]) -> None:
    owner, business = seeded(api)
    response = listing(api, owner, business, **params)
    assert response.status_code == 422, params
    assert response.json()["error"]["code"] == "validation_error"


def test_filter_text_that_looks_like_sql_is_only_rejected(api: Api) -> None:
    owner, business = seeded(api)
    for params in ({"stage": "new'; drop table leads; --"}, {"source": "form' or '1'='1"}):
        assert listing(api, owner, business, **params).status_code == 422
    assert len(found(api, owner, business)) == 5


def test_filters_on_an_empty_business(api: Api) -> None:
    owner, business, _ = live(api)
    body = listing(api, owner, business, stage="won", created_from="2026-01-01").json()
    assert body == {"items": [], "page": 1, "page_size": 25, "total": 0, "has_more": False}


def test_filters_never_cross_businesses(api: Api) -> None:
    alice, alice_business = seeded(api, "Alice Co")
    bob, bob_business = seeded(api, "Bob Co")
    assert found(api, bob, bob_business, stage="won") == ["Cy"]
    assert len(listing(api, bob, bob_business, stage="won").json()["items"]) == 1
    # Another business's id with any filter is the same 404 as without one.
    assert listing(api, bob, alice_business, stage="won").status_code == 404
    assert listing(api, alice, bob_business, source="form").status_code == 404
