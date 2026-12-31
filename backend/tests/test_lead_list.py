"""Lead list tests, run against the in-memory fake and (when configured) Postgres."""

# The imported `api` fixture is reused as a parameter name, which is how pytest works.
# ruff: noqa: F811

from typing import Any
from uuid import UUID, uuid4

import pytest

from app.forms import NewLead
from tests.test_businesses import Api, api  # noqa: F401  (shared fixture)
from tests.test_lead_capture import live, submit

PEOPLE = [
    ("bob", "Bob Stone", "bob@example.com", "Zeta Ltd"),
    ("alice", "alice Moss", "alice@example.com", "acme"),
    ("carol", "Carol Dean", "Carol@example.com", None),
    ("dave", "Dave Pike", "dave@example.com", "Beta Co"),
]


def seed(api: Api, key: str, people: list[tuple[str, str, str, str | None]] = PEOPLE) -> None:
    """Through the store, so the public route's per-address rate limit does not get in the way."""
    for _, name, email, company in people:
        api.store.submit_lead(key, NewLead(name=name, email=email.lower(), company=company))  # type: ignore[attr-defined]


def listing(api: Api, user: UUID, business: UUID, **params: Any) -> Any:
    return api.call(user, "GET", f"/businesses/{business}/leads", params=params)


def names(response: Any) -> list[str]:
    assert response.status_code == 200, response.text
    return [lead["name"] for lead in response.json()["items"]]


def test_newest_first_by_default_with_totals(api: Api) -> None:
    owner, business, key = live(api)
    seed(api, key)
    body = listing(api, owner, business).json()
    assert [lead["name"] for lead in body["items"]] == [
        "Dave Pike",
        "Carol Dean",
        "alice Moss",
        "Bob Stone",
    ]
    assert (body["page"], body["page_size"], body["total"], body["has_more"]) == (1, 25, 4, False)


def test_lead_fields_are_listed_and_consent_text_is_not(api: Api) -> None:
    owner, business, key = live(api)
    submit(
        api, key, {"name": "Sam", "email": "sam@example.com", "company": "Rivera", "message": "Hi"}
    )
    lead = listing(api, owner, business).json()["items"][0]
    assert set(lead) == {
        "id", "name", "email", "phone", "company", "message", "source",
        "duplicate_of", "consented_at", "stage", "stage_changed_at", "created_at",
        "updated_at", "archived_at",
    }  # fmt: skip
    assert (lead["email"], lead["company"], lead["message"], lead["source"]) == (
        "sam@example.com", "Rivera", "Hi", "form",
    )  # fmt: skip


def test_empty_business_has_an_empty_page(api: Api) -> None:
    owner, business, _ = live(api)
    body = listing(api, owner, business).json()
    assert body == {"items": [], "page": 1, "page_size": 25, "total": 0, "has_more": False}


@pytest.mark.parametrize(
    ("sort", "order", "expected"),
    [
        ("created_at", "asc", ["Bob Stone", "alice Moss", "Carol Dean", "Dave Pike"]),
        ("name", "asc", ["alice Moss", "Bob Stone", "Carol Dean", "Dave Pike"]),
        ("name", "desc", ["Dave Pike", "Carol Dean", "Bob Stone", "alice Moss"]),
        # Carol has no company: last in both directions.
        ("company", "asc", ["alice Moss", "Dave Pike", "Bob Stone", "Carol Dean"]),
        ("company", "desc", ["Bob Stone", "Dave Pike", "alice Moss", "Carol Dean"]),
        ("email", "asc", ["alice Moss", "Bob Stone", "Carol Dean", "Dave Pike"]),
    ],
)
def test_sorting(api: Api, sort: str, order: str, expected: list[str]) -> None:
    owner, business, key = live(api)
    seed(api, key)
    assert names(listing(api, owner, business, sort=sort, order=order)) == expected


def test_ties_are_broken_the_same_way_every_time(api: Api) -> None:
    owner, business, key = live(api)
    for i in range(6):
        api.store.submit_lead(key, NewLead(name="Same", email=f"s{i}@example.com"))  # type: ignore[attr-defined]
    first = [x["id"] for x in listing(api, owner, business, sort="name").json()["items"]]
    assert first == sorted(first)  # name ties fall back to id
    assert [
        x["id"] for x in listing(api, owner, business, sort="name", order="desc").json()["items"]
    ] == first


def test_pages_cover_every_lead_exactly_once(api: Api) -> None:
    owner, business, key = live(api)
    seed(api, key)
    seen: list[str] = []
    for page, more in [(1, True), (2, False)]:
        body = listing(api, owner, business, page=page, page_size=2).json()
        assert body["total"] == 4
        assert body["has_more"] is more
        seen += [x["name"] for x in body["items"]]
    assert sorted(seen) == sorted(p[1] for p in PEOPLE)
    assert len(seen) == len(set(seen)) == 4


def test_page_past_the_end_is_empty_not_an_error(api: Api) -> None:
    owner, business, key = live(api)
    seed(api, key)
    body = listing(api, owner, business, page=9).json()
    assert body["items"] == [] and body["total"] == 4 and body["has_more"] is False


@pytest.mark.parametrize(
    "params",
    [
        {"page": 0},
        {"page": -1},
        {"page": 10_001},
        {"page": "x"},
        {"page_size": 0},
        {"page_size": 101},
        {"sort": "password"},
        {"sort": "created_at; drop table leads"},
        {"order": "sideways"},
    ],
)
def test_bad_parameters_are_refused(api: Api, params: dict[str, Any]) -> None:
    owner, business, _ = live(api)
    response = listing(api, owner, business, **params)
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "validation_error"


def test_members_can_list_but_strangers_cannot(api: Api) -> None:
    owner, business, key = live(api)
    seed(api, key)
    member = api.add_member(business)
    assert len(names(listing(api, member, business))) == 4
    stranger = api.user()
    response = listing(api, stranger, business)
    assert response.status_code == 404
    unknown = listing(api, stranger, uuid4())  # same answer as for a business that is absent
    assert unknown.status_code == 404
    assert unknown.json()["error"]["code"] == response.json()["error"]["code"]
    assert response.json()["error"]["code"] == "not_found"


def test_one_business_never_sees_anothers_leads(api: Api) -> None:
    alice, alice_business, alice_key = live(api, "Alice Co")
    bob, bob_business, bob_key = live(api, "Bob Co")
    api.store.submit_lead(alice_key, NewLead(name="Alice Lead", email="a@example.com"))  # type: ignore[attr-defined]
    api.store.submit_lead(bob_key, NewLead(name="Bob Lead", email="b@example.com"))  # type: ignore[attr-defined]
    assert names(listing(api, alice, alice_business)) == ["Alice Lead"]
    assert names(listing(api, bob, bob_business)) == ["Bob Lead"]
    assert listing(api, alice, bob_business).status_code == 404
    assert listing(api, bob, alice_business).status_code == 404
    assert listing(api, alice, alice_business).json()["total"] == 1


def test_list_needs_sign_in(api: Api) -> None:
    assert api.client.get(f"/businesses/{uuid4()}/leads").status_code == 401


def test_repeat_enquiries_show_their_original(api: Api) -> None:
    owner, business, key = live(api)
    api.store.submit_lead(key, NewLead(name="Sam", email="sam@example.com"))  # type: ignore[attr-defined]
    api.store.submit_lead(key, NewLead(name="Sam", email="sam@example.com", message="again"))  # type: ignore[attr-defined]
    items = listing(api, owner, business, order="asc").json()["items"]
    assert items[0]["duplicate_of"] is None
    assert items[1]["duplicate_of"] == items[0]["id"]


# ---- search (Day 20) ----

SEARCH_PEOPLE = [
    ("Ana Ruiz", "ana@example.com", "Acme Bakery", "Need 100% organic flour"),
    ("Ben Cole", "ben@sample.org", "Cole_Works", "Quote for a website"),
    ("Cy Dunn", "cy@example.com", None, "Looking for a bakery partner"),
    ("Di Ellis", "di@example.com", "Ellis & Sons", None),
]


def seed_search(api: Api, key: str) -> None:
    for name, email, company, message in SEARCH_PEOPLE:
        api.store.submit_lead(  # type: ignore[attr-defined]
            key, NewLead(name=name, email=email, company=company, message=message)
        )


def found(api: Api, user: UUID, business: UUID, q: str, **params: Any) -> list[str]:
    return sorted(names(listing(api, user, business, q=q, **params)))


@pytest.mark.parametrize(
    ("q", "expected"),
    [
        ("ana", ["Ana Ruiz"]),  # name
        ("SAMPLE.ORG", ["Ben Cole"]),  # email, ignoring case
        ("bakery", ["Ana Ruiz", "Cy Dunn"]),  # company and message
        ("website", ["Ben Cole"]),  # message
        ("  bakery  ", ["Ana Ruiz", "Cy Dunn"]),  # trimmed
        ("nothing matches this", []),
    ],
)
def test_search_fields(api: Api, q: str, expected: list[str]) -> None:
    owner, business, key = live(api)
    seed_search(api, key)
    assert found(api, owner, business, q) == expected


@pytest.mark.parametrize("q", ["", "   "])
def test_blank_search_means_no_search(api: Api, q: str) -> None:
    owner, business, key = live(api)
    seed_search(api, key)
    assert len(found(api, owner, business, q)) == 4


@pytest.mark.parametrize(
    ("q", "expected"),
    [
        ("%", ["Ana Ruiz"]),  # only a literal percent sign
        ("_", ["Ben Cole"]),  # only a literal underscore
        ("100%", ["Ana Ruiz"]),
        ("a_c", []),  # `_` is not "any one character"
        ("\\", []),
        ("'; drop table leads; --", []),
        ("&", ["Di Ellis"]),
    ],
)
def test_search_is_literal_text(api: Api, q: str, expected: list[str]) -> None:
    owner, business, key = live(api)
    seed_search(api, key)
    assert found(api, owner, business, q) == expected


def test_search_total_paging_and_sorting_follow_the_matches(api: Api) -> None:
    owner, business, key = live(api)
    seed_search(api, key)
    body = listing(
        api, owner, business, q="example.com", page_size=2, sort="name", order="asc"
    ).json()
    assert body["total"] == 3 and body["has_more"] is True
    assert [x["name"] for x in body["items"]] == ["Ana Ruiz", "Cy Dunn"]
    second = listing(
        api, owner, business, q="example.com", page_size=2, page=2, sort="name", order="asc"
    )
    assert [x["name"] for x in second.json()["items"]] == ["Di Ellis"]


def test_search_never_crosses_businesses(api: Api) -> None:
    alice, alice_business, alice_key = live(api, "Alice Co")
    bob, bob_business, bob_key = live(api, "Bob Co")
    api.store.submit_lead(alice_key, NewLead(name="Secret Plan", email="a@example.com"))  # type: ignore[attr-defined]
    api.store.submit_lead(bob_key, NewLead(name="Other", email="b@example.com"))  # type: ignore[attr-defined]
    assert found(api, bob, bob_business, "secret") == []
    assert found(api, alice, alice_business, "secret") == ["Secret Plan"]
    assert listing(api, bob, alice_business, q="secret").status_code == 404


def test_search_text_length_is_limited(api: Api) -> None:
    owner, business, _ = live(api)
    assert listing(api, owner, business, q="x" * 100).status_code == 200
    too_long = listing(api, owner, business, q="x" * 101)
    assert too_long.status_code == 422
    assert too_long.json()["error"]["code"] == "validation_error"
