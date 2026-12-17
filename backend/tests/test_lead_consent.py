"""Consent recording, run against the in-memory fake and (when configured) Postgres."""

# The imported `api` fixture is reused as a parameter name, which is how pytest works.
# ruff: noqa: F811

from typing import Any
from uuid import UUID

import pytest

from tests.test_businesses import Api, api  # noqa: F401  (shared fixture)
from tests.test_forms import form, path, visit
from tests.test_lead_capture import GOOD, live, submit

TEXT = "I agree that Acme may contact me about my enquiry."


def ask(api: Api, owner: UUID, business: UUID, text: str | None = TEXT) -> Any:
    response = api.call(owner, "PATCH", path(business), json={"consent_text": text})
    assert response.status_code == 200, response.text
    return response.json()


def shown(api: Api, key: str) -> Any:
    return visit(api, key).json()["consent"]


def agreed(api: Api, key: str) -> Any:
    return submit(api, key, {**GOOD, "consent_version": shown(api, key)["version"]})


def test_forms_ask_for_no_consent_by_default(api: Api) -> None:
    _, business, key = live(api)
    assert shown(api, key) is None
    assert submit(api, key).status_code == 201
    (lead,) = api.leads(business)
    assert (lead["consent_text"], lead["consented_at"]) == (None, None)


def test_the_exact_wording_and_time_are_recorded(api: Api) -> None:
    owner, business, key = live(api)
    ask(api, owner, business, f"  {TEXT}  ")
    assert shown(api, key)["text"] == TEXT
    assert agreed(api, key).status_code == 201
    (lead,) = api.leads(business)
    assert lead["consent_text"] == TEXT
    assert lead["consented_at"] is not None


@pytest.mark.parametrize("extra", [{}, {"consent_version": None}])
def test_without_agreement_nothing_is_stored(api: Api, extra: dict[str, Any]) -> None:
    owner, business, key = live(api)
    ask(api, owner, business)
    response = submit(api, key, {**GOOD, **extra})
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "consent_required"
    assert api.leads(business) == []


def test_agreement_to_old_wording_is_refused(api: Api) -> None:
    owner, business, key = live(api)
    ask(api, owner, business)
    old = shown(api, key)["version"]
    ask(api, owner, business, "I agree to receive marketing from Acme and its partners.")
    response = submit(api, key, {**GOOD, "consent_version": old})
    assert response.status_code == 409
    assert response.json()["error"]["code"] == "consent_changed"
    assert api.leads(business) == []


def test_restoring_earlier_wording_is_still_a_new_version(api: Api) -> None:
    owner, business, key = live(api)
    first = ask(api, owner, business)["consent_version"]
    ask(api, owner, business, "Something else.")
    assert ask(api, owner, business)["consent_version"] > first
    assert submit(api, key, {**GOOD, "consent_version": first}).status_code == 409


def test_other_edits_do_not_change_the_version(api: Api) -> None:
    owner, business, _ = live(api)
    version = ask(api, owner, business)["consent_version"]
    api.call(owner, "PATCH", path(business), json={"heading": "Hello"})
    assert ask(api, owner, business)["consent_version"] == version
    assert form(api, owner, business)["consent_text"] == TEXT


def test_removing_the_statement(api: Api) -> None:
    owner, business, key = live(api)
    version = ask(api, owner, business)["consent_version"]
    assert ask(api, owner, business, None)["consent_text"] is None
    assert shown(api, key) is None
    stale = submit(api, key, {**GOOD, "consent_version": version})
    assert stale.status_code == 409
    assert submit(api, key).status_code == 201


def test_later_edits_do_not_rewrite_what_was_agreed(api: Api) -> None:
    owner, business, key = live(api)
    ask(api, owner, business)
    agreed(api, key)
    ask(api, owner, business, "New wording.")
    assert api.leads(business)[0]["consent_text"] == TEXT


def test_same_lead_under_new_wording_is_recorded_again(api: Api) -> None:
    owner, business, key = live(api)
    ask(api, owner, business)
    agreed(api, key)
    ask(api, owner, business, "New wording.")
    assert agreed(api, key).status_code == 201
    first, second = api.leads(business)
    assert second["consent_text"] == "New wording."
    assert second["duplicate_of"] == first["id"]


def test_members_cannot_change_the_statement(api: Api) -> None:
    owner, business, key = live(api)
    ask(api, owner, business)
    member = api.add_member(business)
    response = api.call(member, "PATCH", path(business), json={"consent_text": None})
    assert response.status_code == 403
    assert shown(api, key)["text"] == TEXT


@pytest.mark.parametrize(
    "body",
    [
        {"consent_text": ""},
        {"consent_text": "   "},
        {"consent_text": "x" * 1001},
        {"consent_text": "a\x00b"},
        {"consent_text": 5},
        {"consent_version": 7},
    ],
)
def test_bad_statements_are_rejected(api: Api, body: dict[str, Any]) -> None:
    owner, business, _ = live(api)
    before = form(api, owner, business)
    assert api.call(owner, "PATCH", path(business), json=body).status_code == 422
    assert form(api, owner, business) == before


@pytest.mark.parametrize(
    "extra",
    [
        {"consent_version": "1"},
        {"consent_version": True},
        {"consent_version": 0},
        {"consent_version": 2**40},
        {"consent_text": "forged"},
        {"consented_at": "2020-01-01T00:00:00Z"},
    ],
)
def test_bad_consent_fields_in_a_submission(api: Api, extra: dict[str, Any]) -> None:
    _, business, key = live(api)
    response = submit(api, key, {**GOOD, **extra})
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "validation_error"
    assert api.leads(business) == []


def test_honeypot_answer_does_not_depend_on_consent(api: Api) -> None:
    owner, business, key = live(api)
    ask(api, owner, business)
    assert submit(api, key, {**GOOD, "website": "spam"}).status_code == 201
    assert api.leads(business) == []
