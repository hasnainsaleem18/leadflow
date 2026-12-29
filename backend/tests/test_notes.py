"""Lead notes, run against the in-memory fake and (when configured) Postgres."""

# The imported `api` fixture is reused as a parameter name, which is how pytest works.
# ruff: noqa: F811

from typing import Any
from uuid import UUID, uuid4

import pytest

from app.notes import MAX_NOTE_LENGTH
from tests.test_businesses import Api, api  # noqa: F401  (shared fixture)
from tests.test_lead_stages import setup_lead


def path(business: UUID, lead: Any, note: Any = None) -> str:
    base = f"/businesses/{business}/leads/{lead}/notes"
    return f"{base}/{note}" if note else base


def add(api: Api, user: UUID, business: UUID, lead: UUID, body: Any = "Called back") -> Any:
    return api.call(user, "POST", path(business, lead), json={"body": body})


def test_a_member_adds_a_note_and_is_its_author(api: Api) -> None:
    owner, business, lead, _ = setup_lead(api)
    teammate = api.add_member(business)
    response = add(api, teammate, business, lead, "  Wants a quote\nby Friday  ")
    assert response.status_code == 201, response.text
    note = response.json()
    assert note["body"] == "Wants a quote\nby Friday"  # trimmed, line break kept
    assert note["author_id"] == str(teammate) and note["lead_id"] == str(lead)
    assert note["updated_at"] == note["created_at"]
    listed = api.call(owner, "GET", path(business, lead)).json()
    assert listed == {"items": [note], "total": 1, "has_more": False}


def test_the_author_cannot_be_chosen_by_the_caller(api: Api) -> None:
    owner, business, lead, _ = setup_lead(api)
    body = {"body": "Hi", "author_id": str(uuid4())}
    assert api.call(owner, "POST", path(business, lead), json=body).status_code == 422


def test_notes_are_listed_newest_first_and_paged(api: Api) -> None:
    owner, business, lead, _ = setup_lead(api)
    for n in range(5):
        assert add(api, owner, business, lead, f"note {n}").status_code == 201
    first = api.call(owner, "GET", path(business, lead) + "?limit=2").json()
    assert [n["body"] for n in first["items"]] == ["note 4", "note 3"]
    assert first["total"] == 5 and first["has_more"] is True
    last = api.call(owner, "GET", path(business, lead) + "?limit=2&offset=4").json()
    assert [n["body"] for n in last["items"]] == ["note 0"] and last["has_more"] is False
    beyond = api.call(owner, "GET", path(business, lead) + "?offset=50").json()
    assert beyond == {"items": [], "total": 5, "has_more": False}


def test_a_lead_with_no_notes_has_an_empty_list(api: Api) -> None:
    owner, business, lead, _ = setup_lead(api)
    response = api.call(owner, "GET", path(business, lead))
    assert response.json() == {"items": [], "total": 0, "has_more": False}


@pytest.mark.parametrize("params", ["limit=0", "limit=101", "offset=-1", "limit=x"])
def test_bad_paging_is_422(api: Api, params: str) -> None:
    owner, business, lead, _ = setup_lead(api)
    assert api.call(owner, "GET", path(business, lead) + "?" + params).status_code == 422


@pytest.mark.parametrize(
    "body",
    ["", "   ", "\n\t ", "x" * (MAX_NOTE_LENGTH + 1), "nul\x00byte", "esc\x1b[31m", None, 5, ["a"]],
)
def test_bad_note_text_is_422_and_stores_nothing(api: Api, body: Any) -> None:
    owner, business, lead, _ = setup_lead(api)
    assert add(api, owner, business, lead, body).status_code == 422
    assert api.call(owner, "GET", path(business, lead)).json()["total"] == 0


def test_the_longest_note_and_unusual_text_are_kept_exactly(api: Api) -> None:
    owner, business, lead, _ = setup_lead(api)
    for text in [
        "é" * MAX_NOTE_LENGTH,
        "<script>alert(1)</script> & '; drop table leads;--",
        "日本語 🚀",
    ]:
        response = add(api, owner, business, lead, text)
        assert response.status_code == 201, response.text
        assert response.json()["body"] == text  # stored as plain text, never rewritten


def test_a_missing_body_or_extra_field_is_422(api: Api) -> None:
    owner, business, lead, _ = setup_lead(api)
    assert api.call(owner, "POST", path(business, lead), json={}).status_code == 422
    assert (
        api.call(owner, "POST", path(business, lead), json={"body": "a", "x": 1}).status_code == 422
    )


def test_only_the_author_edits_and_the_time_moves(api: Api) -> None:
    owner, business, lead, _ = setup_lead(api)
    teammate = api.add_member(business)
    note = add(api, teammate, business, lead).json()
    # Not even the owner may put words in a teammate's mouth.
    refused = api.call(owner, "PATCH", path(business, lead, note["id"]), json={"body": "x"})
    assert refused.status_code == 403
    edited = api.call(teammate, "PATCH", path(business, lead, note["id"]), json={"body": "New"})
    assert edited.status_code == 200
    body = edited.json()
    assert body["body"] == "New" and body["author_id"] == str(teammate)
    assert body["created_at"] == note["created_at"] and body["updated_at"] >= note["updated_at"]
    assert api.call(owner, "GET", path(business, lead)).json()["items"][0]["body"] == "New"


def test_an_edit_is_validated_like_a_new_note(api: Api) -> None:
    owner, business, lead, _ = setup_lead(api)
    note = add(api, owner, business, lead).json()
    for bad in ["", "  ", "x" * (MAX_NOTE_LENGTH + 1)]:
        response = api.call(owner, "PATCH", path(business, lead, note["id"]), json={"body": bad})
        assert response.status_code == 422
    assert api.call(owner, "GET", path(business, lead)).json()["items"][0]["body"] == "Called back"


def test_the_author_or_an_owner_deletes_but_another_member_cannot(api: Api) -> None:
    owner, business, lead, _ = setup_lead(api)
    writer, other = api.add_member(business), api.add_member(business)
    mine = add(api, writer, business, lead, "mine").json()["id"]
    assert api.call(other, "DELETE", path(business, lead, mine)).status_code == 403
    assert api.call(owner, "GET", path(business, lead)).json()["total"] == 1
    assert api.call(writer, "DELETE", path(business, lead, mine)).status_code == 204
    theirs = add(api, writer, business, lead, "theirs").json()["id"]
    assert api.call(owner, "DELETE", path(business, lead, theirs)).status_code == 204
    assert api.call(owner, "GET", path(business, lead)).json()["total"] == 0
    assert api.call(owner, "DELETE", path(business, lead, theirs)).status_code == 404


def test_outsiders_get_404_for_every_note_route(api: Api) -> None:
    owner, business, lead, _ = setup_lead(api)
    note = add(api, owner, business, lead).json()["id"]
    outsider = api.user()
    for method, where, kw in [
        ("GET", path(business, lead), {}),
        ("POST", path(business, lead), {"json": {"body": "hi"}}),
        ("PATCH", path(business, lead, note), {"json": {"body": "hi"}}),
        ("DELETE", path(business, lead, note), {}),
    ]:
        assert api.call(outsider, method, where, **kw).status_code == 404, (method, where)
    assert api.call(owner, "GET", path(business, lead)).json()["items"][0]["body"] == "Called back"


def test_another_tenants_ids_do_not_work_through_your_own_business(api: Api) -> None:
    alice, acme, acme_lead, _ = setup_lead(api)
    acme_note = add(api, alice, acme, acme_lead, "secret").json()["id"]
    bob = api.user()
    bobs = api.create(bob, "Bobs")
    # Your business, their lead.
    assert api.call(bob, "GET", path(bobs, acme_lead)).status_code == 404
    assert add(api, bob, bobs, acme_lead).status_code == 404
    # Your business and your lead, their note.
    bobs_lead = setup_lead(api, "Pat")[2]
    for method, kw in [("PATCH", {"json": {"body": "x"}}), ("DELETE", {})]:
        got = api.call(bob, method, path(bobs, bobs_lead, acme_note), **kw)
        assert got.status_code == 404
    assert api.call(alice, "GET", path(acme, acme_lead)).json()["items"][0]["body"] == "secret"
    assert api.call(bob, "GET", path(acme, acme_lead)).status_code == 404


def test_a_note_cannot_be_reached_through_another_lead(api: Api) -> None:
    owner, business, lead, key = setup_lead(api)
    from tests.test_lead_stages import add_lead, lead_id

    add_lead(api, key, "Pat")
    other = lead_id(api, owner, business, "Pat")
    note = add(api, owner, business, lead).json()["id"]
    assert (
        api.call(owner, "PATCH", path(business, other, note), json={"body": "x"}).status_code == 404
    )
    assert api.call(owner, "DELETE", path(business, other, note)).status_code == 404
    assert api.call(owner, "GET", path(business, other)).json()["total"] == 0


def test_unknown_lead_note_and_bad_ids(api: Api) -> None:
    owner, business, lead, _ = setup_lead(api)
    assert api.call(owner, "GET", path(business, uuid4())).status_code == 404
    assert add(api, owner, business, uuid4()).status_code == 404
    assert api.call(owner, "DELETE", path(business, lead, uuid4())).status_code == 404
    assert api.call(owner, "GET", path(business, "nope")).status_code == 422
    assert api.call(owner, "DELETE", path(business, lead, "nope")).status_code == 422


def test_signing_in_is_required(api: Api) -> None:
    _, business, lead, _ = setup_lead(api)
    assert api.client.get(path(business, lead)).status_code == 401
    assert api.client.post(path(business, lead), json={"body": "a"}).status_code == 401


def test_notes_do_not_leak_into_the_lead_itself(api: Api) -> None:
    owner, business, lead, _ = setup_lead(api)
    add(api, owner, business, lead, "private words")
    detail = api.call(owner, "GET", f"/businesses/{business}/leads/{lead}")
    assert "private words" not in detail.text
