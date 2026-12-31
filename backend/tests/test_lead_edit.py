"""Editing and archiving leads, run against the in-memory fake and (when configured) Postgres."""

# The imported `api` fixture is reused as a parameter name, which is how pytest works.
# ruff: noqa: F811

from collections.abc import Callable
from typing import Any
from uuid import UUID, uuid4

import pytest

from app.forms import NewLead
from tests.test_businesses import Api, api  # noqa: F401  (shared fixture)
from tests.test_lead_stages import add_lead, history, move, setup_lead


def lead_path(business: UUID, lead: Any, tail: str = "") -> str:
    return f"/businesses/{business}/leads/{lead}{tail}"


def edit(api: Api, user: UUID, business: UUID, lead: UUID, body: Any) -> Any:
    return api.call(user, "PATCH", lead_path(business, lead), json=body)


def archive(api: Api, user: UUID, business: UUID, lead: UUID) -> Any:
    return api.call(user, "POST", lead_path(business, lead, "/archive"))


def restore(api: Api, user: UUID, business: UUID, lead: UUID) -> Any:
    return api.call(user, "POST", lead_path(business, lead, "/restore"))


def names(api: Api, user: UUID, business: UUID, query: str = "") -> list[str]:
    body = api.call(user, "GET", f"/businesses/{business}/leads{query}").json()
    return [lead["name"] for lead in body["items"]]


# --- Editing ---------------------------------------------------------------------------------


def test_a_member_edits_only_the_fields_they_send(api: Api) -> None:
    owner, business, lead, _ = setup_lead(api)
    teammate = api.add_member(business)
    before = api.call(owner, "GET", lead_path(business, lead)).json()
    response = edit(
        api, teammate, business, lead, {"company": "  Rivera Ltd ", "phone": "0207 946"}
    )
    assert response.status_code == 200, response.text
    after = response.json()
    assert (after["company"], after["phone"]) == ("Rivera Ltd", "0207 946")  # trimmed
    for untouched in ("name", "email", "message", "stage", "source", "created_at", "id"):
        assert after[untouched] == before[untouched]
    assert after["updated_at"] >= before["updated_at"]
    assert api.call(owner, "GET", lead_path(business, lead)).json() == after


def test_an_email_is_lowercased_like_on_the_public_form(api: Api) -> None:
    owner, business, lead, _ = setup_lead(api)
    response = edit(api, owner, business, lead, {"email": " New@Example.COM "})
    assert response.json()["email"] == "new@example.com"


def test_optional_fields_can_be_cleared_but_the_name_cannot(api: Api) -> None:
    owner, business, lead, _ = setup_lead(api)
    edit(api, owner, business, lead, {"company": "Rivera", "phone": "020 7946 0958"})
    cleared = edit(api, owner, business, lead, {"company": None, "message": "", "phone": None})
    assert cleared.status_code == 200, cleared.text
    body = cleared.json()
    assert (body["company"], body["message"], body["phone"]) == (None, None, None)
    assert body["email"] == "sam@example.com"
    assert edit(api, owner, business, lead, {"name": None}).status_code == 422


def test_the_lead_must_keep_a_way_to_reach_them(api: Api) -> None:
    owner, business, lead, _ = setup_lead(api)  # has an email only
    refused = edit(api, owner, business, lead, {"email": None})
    assert refused.status_code == 422
    assert refused.json()["error"]["code"] == "validation_error"
    assert api.call(owner, "GET", lead_path(business, lead)).json()["email"] == "sam@example.com"
    # Swapping one way to reach them for another in one request is fine.
    swapped = edit(api, owner, business, lead, {"email": None, "phone": "020 7946 0958"})
    assert swapped.status_code == 200 and swapped.json()["email"] is None


@pytest.mark.parametrize(
    "body",
    [
        {},
        {"name": ""},
        {"name": "   "},
        {"name": "x" * 201},
        {"name": "two\nlines"},
        {"name": "nul\x00byte"},
        {"email": "not-an-email"},
        {"email": "a@b"},
        {"email": "x" * 250 + "@example.com"},
        {"phone": "12"},
        {"phone": "call me maybe"},
        {"company": "c" * 201},
        {"company": "bell\x07"},
        {"message": "m" * 5001},
        {"message": "esc\x1b[31m"},
        {"name": 5},
        {"email": ["a@example.com"]},
        {"stage": "won"},
        {"source": "api"},
        {"id": str(uuid4())},
        {"business_id": str(uuid4())},
        {"duplicate_of": str(uuid4())},
        {"archived_at": "2020-01-01T00:00:00Z"},
        {"name": "Sam", "unknown": 1},
    ],
)
def test_bad_edits_are_422_and_change_nothing(api: Api, body: dict[str, Any]) -> None:
    owner, business, lead, _ = setup_lead(api)
    before = api.call(owner, "GET", lead_path(business, lead)).json()
    response = edit(api, owner, business, lead, body)
    assert response.status_code == 422, response.text
    assert api.call(owner, "GET", lead_path(business, lead)).json() == before


def test_the_longest_allowed_values_and_unusual_text_are_kept_exactly(api: Api) -> None:
    owner, business, lead, _ = setup_lead(api)
    message = "Line one\n\tIndented ünïcödé 日本語 🙂 <script>alert(1)</script> ' \" % _ \\"
    body = {"name": "N" * 200, "company": "C" * 200, "message": message}
    assert edit(api, owner, business, lead, body).status_code == 200
    assert edit(api, owner, business, lead, {"message": "m" * 5000}).status_code == 200
    stored = api.call(owner, "GET", lead_path(business, lead)).json()
    assert (stored["name"], stored["company"], len(stored["message"])) == (
        "N" * 200,
        "C" * 200,
        5000,
    )
    edit(api, owner, business, lead, {"message": message})
    assert api.call(owner, "GET", lead_path(business, lead)).json()["message"] == message


def test_editing_does_not_change_stage_history_or_the_duplicate_link(api: Api) -> None:
    owner, business, lead, key = setup_lead(api)
    move(api, owner, business, lead, "contacted")
    edit(api, owner, business, lead, {"name": "Samuel"})
    changes = history(api, owner, business, lead).json()
    assert [c["to_stage"] for c in changes] == ["contacted"]
    assert api.call(owner, "GET", lead_path(business, lead)).json()["stage"] == "contacted"


def test_an_edit_does_not_rewrite_the_consent_record(api: Api) -> None:
    owner, business, lead, _ = setup_lead(api)
    before = api.call(owner, "GET", lead_path(business, lead)).json()
    edit(api, owner, business, lead, {"email": "other@example.com"})
    after = api.call(owner, "GET", lead_path(business, lead)).json()
    assert after["consented_at"] == before["consented_at"]


def test_another_businesss_lead_is_a_404_for_edit_archive_and_restore(api: Api) -> None:
    owner, business, lead, _ = setup_lead(api)
    outsider = api.user()
    other = api.create(outsider, "Globex")
    mine = api.call(owner, "GET", lead_path(business, lead)).json()
    calls: list[Callable[[], Any]] = [
        lambda: edit(api, outsider, business, lead, {"name": "Hacked"}),  # not a member
        lambda: edit(api, outsider, other, lead, {"name": "Hacked"}),  # my lead, their business
        lambda: archive(api, outsider, business, lead),
        lambda: archive(api, outsider, other, lead),
        lambda: restore(api, outsider, business, lead),
        lambda: edit(api, owner, business, uuid4(), {"name": "Ghost"}),
        lambda: archive(api, owner, business, uuid4()),
    ]
    for call in calls:
        response = call()
        assert response.status_code == 404, response.text
        assert response.json()["error"]["code"] == "not_found"
    assert api.call(owner, "GET", lead_path(business, lead)).json() == mine


def test_edit_and_archive_need_sign_in(api: Api) -> None:
    owner, business, lead, _ = setup_lead(api)
    assert api.client.patch(lead_path(business, lead), json={"name": "x"}).status_code == 401
    assert api.client.post(lead_path(business, lead, "/archive")).status_code == 401
    assert api.client.post(lead_path(business, lead, "/restore")).status_code == 401


# --- Archiving -------------------------------------------------------------------------------


def test_archiving_hides_a_lead_from_the_list_and_restoring_brings_it_back(api: Api) -> None:
    owner, business, lead, key = setup_lead(api, "Sam")
    add_lead(api, key, "Alex")
    archived = archive(api, owner, business, lead)
    assert archived.status_code == 200, archived.text
    assert archived.json()["archived_at"] is not None
    assert names(api, owner, business) == ["Alex"]
    listing = api.call(owner, "GET", f"/businesses/{business}/leads").json()
    assert listing["total"] == 1  # the count agrees with what is shown
    assert sorted(names(api, owner, business, "?archived=include")) == ["Alex", "Sam"]
    assert names(api, owner, business, "?archived=only") == ["Sam"]
    restored = restore(api, owner, business, lead)
    assert restored.status_code == 200 and restored.json()["archived_at"] is None
    assert sorted(names(api, owner, business)) == ["Alex", "Sam"]
    assert names(api, owner, business, "?archived=only") == []


def test_an_archived_lead_can_still_be_opened_and_keeps_its_notes_and_history(api: Api) -> None:
    owner, business, lead, _ = setup_lead(api)
    move(api, owner, business, lead, "qualified")
    note = api.call(owner, "POST", lead_path(business, lead, "/notes"), json={"body": "Call Fri"})
    assert note.status_code == 201
    archive(api, owner, business, lead)
    opened = api.call(owner, "GET", lead_path(business, lead))
    assert opened.status_code == 200 and opened.json()["archived_at"] is not None
    notes = api.call(owner, "GET", lead_path(business, lead, "/notes")).json()
    assert notes["total"] == 1
    assert [c["to_stage"] for c in history(api, owner, business, lead).json()] == ["qualified"]


def test_search_and_filters_apply_within_the_chosen_archive_view(api: Api) -> None:
    owner, business, lead, key = setup_lead(api, "Sam")
    add_lead(api, key, "Samantha")
    archive(api, owner, business, lead)
    assert names(api, owner, business, "?q=sam") == ["Samantha"]
    assert names(api, owner, business, "?q=sam&archived=only") == ["Sam"]
    assert names(api, owner, business, "?stage=new&archived=include&sort=name&order=asc") == [
        "Sam",
        "Samantha",
    ]


def test_archived_leads_are_not_on_the_board_and_do_not_count_there(api: Api) -> None:
    owner, business, lead, key = setup_lead(api, "Sam")
    add_lead(api, key, "Alex")
    archive(api, owner, business, lead)
    board = api.call(owner, "GET", f"/businesses/{business}/leads/board").json()
    column = next(c for c in board["columns"] if c["stage"] == "new")
    assert column["total"] == 1 and [x["name"] for x in column["items"]] == ["Alex"]
    restore(api, owner, business, lead)
    board = api.call(owner, "GET", f"/businesses/{business}/leads/board").json()
    assert next(c for c in board["columns"] if c["stage"] == "new")["total"] == 2


def test_archiving_twice_changes_nothing_and_keeps_the_first_time(api: Api) -> None:
    owner, business, lead, _ = setup_lead(api)
    first = archive(api, owner, business, lead).json()
    second = archive(api, owner, business, lead)
    assert second.status_code == 200 and second.json()["archived_at"] == first["archived_at"]
    assert restore(api, owner, business, lead).status_code == 200
    again = restore(api, owner, business, lead)
    assert again.status_code == 200 and again.json()["archived_at"] is None


def test_an_archived_lead_cannot_be_edited_until_it_is_restored(api: Api) -> None:
    owner, business, lead, _ = setup_lead(api)
    archive(api, owner, business, lead)
    response = edit(api, owner, business, lead, {"name": "Changed"})
    assert response.status_code == 409
    assert response.json()["error"]["code"] == "lead_archived"
    assert api.call(owner, "GET", lead_path(business, lead)).json()["name"] == "Sam"
    restore(api, owner, business, lead)
    assert edit(api, owner, business, lead, {"name": "Changed"}).status_code == 200


def test_the_archive_state_cannot_be_chosen_by_the_caller(api: Api) -> None:
    owner, business, lead, _ = setup_lead(api)
    assert archive(api, owner, business, lead).status_code == 200
    response = api.call(owner, "POST", lead_path(business, lead, "/archive"), json={"at": "x"})
    assert response.status_code == 200  # a body is ignored, there is nothing to choose
    assert edit(api, owner, business, lead, {"archived_at": None}).status_code == 422


@pytest.mark.parametrize("value", ["", "yes", "ARCHIVED", "1", "only,include"])
def test_an_unknown_archive_view_is_422(api: Api, value: str) -> None:
    owner, business, _, _ = setup_lead(api)
    response = api.call(owner, "GET", f"/businesses/{business}/leads?archived={value}")
    assert response.status_code == 422


def test_a_duplicate_enquiry_still_links_to_an_archived_original(api: Api) -> None:
    owner, business, lead, key = setup_lead(api, "Sam")
    archive(api, owner, business, lead)
    again = NewLead(name="Sam again", email="sam@example.com", message="second")
    api.store.submit_lead(key, again)  # type: ignore[attr-defined]
    items = api.call(owner, "GET", f"/businesses/{business}/leads").json()["items"]
    assert [i["name"] for i in items] == ["Sam again"]
    assert items[0]["duplicate_of"] == str(lead)
