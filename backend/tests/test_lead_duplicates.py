"""Duplicate detection, run against the in-memory fake and (when configured) Postgres."""

# The imported `api` fixture is reused as a parameter name, which is how pytest works.
# ruff: noqa: F811

from typing import Any

import pytest

from tests.test_businesses import Api, api  # noqa: F401  (shared fixture)
from tests.test_forms import enable
from tests.test_lead_capture import live, submit

FIRST: dict[str, Any] = {"name": "Sam", "email": "sam@example.com", "phone": "+44 20 7946 0958"}


@pytest.mark.parametrize(
    "again",
    [
        {"name": "Sam", "email": "sam@example.com", "message": "Any news?"},
        {"name": "S. Rivera", "email": " SAM@Example.com "},
        {"name": "Sam", "phone": "+44 (20) 7946-0958"},
        {"name": "Sam", "email": "work@example.com", "phone": "+442079460958"},
    ],
)
def test_same_email_or_phone_is_kept_and_linked(api: Api, again: dict[str, Any]) -> None:
    _, business, key = live(api)
    assert submit(api, key, FIRST).status_code == 201
    assert submit(api, key, again).status_code == 201
    first, second = api.leads(business)
    assert first["duplicate_of"] is None
    assert second["duplicate_of"] == first["id"]


def test_different_people_are_not_linked(api: Api) -> None:
    _, business, key = live(api)
    submit(api, key, FIRST)
    submit(api, key, {"name": "Sam", "email": "other@example.com", "phone": "07700 900123"})
    assert [x["duplicate_of"] for x in api.leads(business)] == [None, None]


def test_missing_values_do_not_match_each_other(api: Api) -> None:
    _, business, key = live(api)
    submit(api, key, {"name": "A", "email": "a@example.com"})
    submit(api, key, {"name": "B", "email": "b@example.com"})
    submit(api, key, {"name": "C", "phone": "07700 900123"})
    submit(api, key, {"name": "D", "phone": "07700 900456"})
    assert [x["duplicate_of"] for x in api.leads(business)] == [None] * 4


def test_every_repeat_points_at_the_first_lead(api: Api) -> None:
    _, business, key = live(api)
    submit(api, key, {"name": "Sam", "email": "sam@example.com"})
    submit(api, key, {"name": "Sam", "email": "sam@example.com", "phone": "07700 900123"})
    submit(api, key, {"name": "Sam", "phone": "07700 900123"})  # matches only the second directly
    first, second, third = api.leads(business)
    assert second["duplicate_of"] == third["duplicate_of"] == first["id"]


def test_identical_resubmission_is_stored_once_and_looks_the_same(api: Api) -> None:
    _, business, key = live(api)
    one, two = submit(api, key, FIRST), submit(api, key, FIRST)
    assert (one.status_code, one.text) == (two.status_code, two.text)
    assert len(api.leads(business)) == 1


def test_matching_never_crosses_businesses(api: Api) -> None:
    owner, first, key_a = live(api, "First")
    second = api.create(owner, "Second")
    key_b = enable(api, owner, second)
    submit(api, key_a, FIRST)
    submit(api, key_b, FIRST)
    assert [x["duplicate_of"] for x in api.leads(first)] == [None]
    assert [x["duplicate_of"] for x in api.leads(second)] == [None]


@pytest.mark.parametrize("field", ["duplicate_of", "phone_digits"])
def test_visitors_cannot_set_duplicate_fields(api: Api, field: str) -> None:
    _, business, key = live(api)
    assert submit(api, key, {**FIRST, field: "1"}).status_code == 422
    assert api.leads(business) == []
