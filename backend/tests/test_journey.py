"""End-to-end journeys through the whole API (weeks 1-2 hardening).

These tests use the real application, middleware, token checks and error handling, never calling
a store directly, and run against the in-memory fake and (when configured) Postgres. They check
that the pieces built one day at a time still work together, and that tenants stay apart across
every route, not just the one each earlier test was written for.
"""

# The imported `api` fixture is reused as a parameter name, which is how pytest works.
# ruff: noqa: F811

import re
from typing import Any
from uuid import UUID, uuid4

from tests.test_auth import token
from tests.test_businesses import Api, api  # noqa: F401  (shared fixture)
from tests.test_forms import enable, path, visit
from tests.test_invites import accept, invite
from tests.test_lead_capture import submit

CONSENT = "I agree that Acme may contact me about my enquiry."
MARKER = "zq-private-marker-7731"  # text that must never come back out in an error


def sign_in_headers(user: UUID, email: str | None = None) -> dict[str, str]:
    return {"Authorization": f"Bearer {token(sub=str(user), email=email)}"}


def test_a_business_goes_from_sign_up_to_a_stored_lead(api: Api) -> None:
    """The whole product as it stands: set up, invite, publish, receive, repeat, rotate."""
    owner = api.user()
    assert api.call(owner, "GET", "/businesses").json() == []  # a new user has nothing

    business = api.create(owner, "  Acme Plumbing ")
    assert api.call(owner, "GET", "/businesses").json()[0]["name"] == "Acme Plumbing"

    # Teammate joins through an invite; the code alone is not enough, the address must match.
    issued = invite(api, owner, business, email="Sam@Example.com")
    teammate = api.user()
    assert (
        accept(api, teammate, issued["code"], email="someone-else@example.com").status_code == 404
    )
    assert accept(api, teammate, issued["code"], email="sam@example.com").status_code == 200
    roles = {
        m["user_id"]: m["role"]
        for m in api.call(owner, "GET", f"/businesses/{business}/members").json()
    }
    assert roles == {str(owner): "owner", str(teammate): "member"}

    # Members may look at the form but not change it; the form starts switched off.
    assert api.call(teammate, "GET", path(business)).json()["enabled"] is False
    refused = api.call(teammate, "PATCH", path(business), json={"enabled": True})
    assert refused.status_code == 403
    key = api.call(owner, "GET", path(business)).json()["public_key"]
    assert visit(api, key).status_code == 404 and api.leads(business) == []

    # The owner words the form and switches it on; visitors then see exactly that.
    changes = {"heading": "Get a quote", "enabled": True, "consent_text": CONSENT}
    assert api.call(owner, "PATCH", path(business), json=changes).status_code == 200
    page = visit(api, key).json()
    assert page["business_name"] == "Acme Plumbing" and page["heading"] == "Get a quote"
    assert page["consent"]["text"] == CONSENT
    version = page["consent"]["version"]

    # A visitor must agree to the wording they were shown.
    lead = {"name": "Pat Visitor", "email": "pat@example.com", "message": "Leaking tap"}
    assert submit(api, key, lead).json()["error"]["code"] == "consent_required"
    assert submit(api, key, {**lead, "consent_version": version}).status_code == 201

    # A repeat enquiry is kept and linked; a bot's submission is swallowed without a trace.
    again = {"name": "Pat", "email": "PAT@example.com", "consent_version": version}
    assert submit(api, key, again).status_code == 201
    bot = {**lead, "email": "bot@example.com", "consent_version": version, "website": "spam.test"}
    assert submit(api, key, bot).status_code == 201
    first, second = api.leads(business)
    assert (first["name"], first["source"], first["consent_text"]) == (
        "Pat Visitor",
        "form",
        CONSENT,
    )
    assert first["duplicate_of"] is None and second["duplicate_of"] == first["id"]

    # Changing the wording invalidates what visitors were shown; rotating the key kills the link.
    api.call(owner, "PATCH", path(business), json={"consent_text": CONSENT + " Thanks."})
    stale = submit(api, key, {**lead, "email": "late@example.com", "consent_version": version})
    assert stale.status_code == 409 and stale.json()["error"]["code"] == "consent_changed"
    new_key = api.call(owner, "POST", f"{path(business)}/rotate-key").json()["public_key"]
    assert new_key != key
    assert visit(api, key).status_code == 404 and visit(api, new_key).status_code == 200
    assert submit(api, key, {**lead, "consent_version": version}).status_code == 404

    # Nothing above stored anything beyond the two real enquiries.
    assert [x["email"] for x in api.leads(business)] == ["pat@example.com", "pat@example.com"]

    # Removing the teammate cuts them off at once.
    assert (
        api.call(owner, "DELETE", f"/businesses/{business}/members/{teammate}").status_code == 204
    )
    assert api.call(teammate, "GET", path(business)).status_code == 404
    assert api.call(teammate, "GET", "/businesses").json() == []


def routes_for(
    business: UUID, member: UUID, invite_id: UUID
) -> list[tuple[str, str, dict[str, Any]]]:
    base = f"/businesses/{business}"
    return [
        ("GET", base, {}),
        ("PATCH", base, {"json": {"name": "Taken over"}}),
        ("GET", f"{base}/members", {}),
        ("PATCH", f"{base}/members/{member}", {"json": {"role": "member"}}),
        ("DELETE", f"{base}/members/{member}", {}),
        ("GET", f"{base}/invites", {}),
        ("POST", f"{base}/invites", {"json": {"email": "x@example.com", "role": "owner"}}),
        ("DELETE", f"{base}/invites/{invite_id}", {}),
        ("GET", f"{base}/form", {}),
        ("PATCH", f"{base}/form", {"json": {"enabled": False, "heading": "Hijacked"}}),
        ("POST", f"{base}/form/rotate-key", {}),
        ("GET", f"{base}/leads", {}),
        ("GET", f"{base}/leads", {"params": {"sort": "name", "order": "asc", "page_size": 100}}),
        ("GET", f"{base}/leads/board", {}),
        ("GET", f"{base}/leads/board", {"params": {"per_stage": 50}}),
        ("PATCH", f"{base}/leads/{uuid4()}/stage", {"json": {"stage": "won"}}),
        ("GET", f"{base}/leads/{uuid4()}/stage-history", {}),
    ]


def test_an_outsider_reaches_nothing_of_another_business(api: Api) -> None:
    """Every business-scoped route answers an outsider with the same 404 as a missing business."""
    owner, outsider = api.user(), api.user()
    business = api.create(owner, "Private Co")
    member = api.add_member(business)
    pending = invite(api, owner, business, email="later@example.com")
    invite_id = UUID(api.call(owner, "GET", f"/businesses/{business}/invites").json()[0]["id"])
    key = enable(api, owner, business)
    api.call(owner, "PATCH", path(business), json={"consent_text": CONSENT})

    for method, url, kw in routes_for(business, member, invite_id):
        real = api.call(outsider, method, url, **kw)
        # Ask about a business that does not exist: the answer must be indistinguishable.
        ghost = api.call(outsider, method, url.replace(str(business), str(uuid4())), **kw)
        assert real.status_code == ghost.status_code == 404, (method, url)
        assert real.json()["error"]["code"] == ghost.json()["error"]["code"], (method, url)
        for text in ("Private Co", key, pending["code"], str(member), CONSENT):
            assert text not in real.text, (method, url)

    # Nothing the outsider tried changed anything.
    assert api.call(owner, "GET", f"/businesses/{business}").json()["name"] == "Private Co"
    form = api.call(owner, "GET", path(business)).json()
    assert (form["public_key"], form["enabled"], form["heading"]) == (key, True, "Contact us")
    assert len(api.call(owner, "GET", f"/businesses/{business}/members").json()) == 2
    assert api.call(outsider, "GET", "/businesses").json() == []


def test_a_member_cannot_do_an_owners_work(api: Api) -> None:
    owner = api.user()
    business = api.create(owner)
    member = api.add_member(business)
    peer = api.add_member(business)
    pending = api.call(owner, "POST", f"/businesses/{business}/invites", json={"email": "a@b.co"})
    invite_id = pending.json()["id"]
    base = f"/businesses/{business}"
    forbidden: list[tuple[str, str, dict[str, Any]]] = [
        ("PATCH", base, {"json": {"name": "Mine now"}}),
        ("PATCH", f"{base}/members/{peer}", {"json": {"role": "owner"}}),
        ("PATCH", f"{base}/members/{member}", {"json": {"role": "owner"}}),  # promote self
        ("DELETE", f"{base}/members/{peer}", {}),
        ("GET", f"{base}/invites", {}),
        ("POST", f"{base}/invites", {"json": {"email": "x@example.com"}}),
        ("DELETE", f"{base}/invites/{invite_id}", {}),
        ("PATCH", f"{base}/form", {"json": {"enabled": True}}),
        ("POST", f"{base}/form/rotate-key", {}),
    ]
    for method, url, kw in forbidden:
        assert api.call(member, method, url, **kw).status_code == 403, (method, url)
    roles = {m["user_id"]: m["role"] for m in api.call(owner, "GET", f"{base}/members").json()}
    assert roles[str(member)] == roles[str(peer)] == "member"
    assert api.call(owner, "GET", base).json()["name"] == "Acme"


def test_two_businesses_keep_their_leads_and_keys_apart(api: Api) -> None:
    alice, bob = api.user(), api.user()
    acme, bobs = api.create(alice, "Acme"), api.create(bob, "Bobs")
    key_a, key_b = enable(api, alice, acme), enable(api, bob, bobs)
    shared = {"email": "same@example.com"}  # the same person asks both businesses

    submit(api, key_a, {"name": "To Acme", **shared})
    submit(api, key_b, {"name": "To Bobs", **shared})
    submit(api, key_b, {"name": "To Bobs again", **shared})

    assert [x["name"] for x in api.leads(acme)] == ["To Acme"]
    assert [x["name"] for x in api.leads(bobs)] == ["To Bobs", "To Bobs again"]
    # Duplicate links stay inside one business, so Bob's second lead points at his own first.
    bobs_first, bobs_second = api.leads(bobs)
    assert bobs_second["duplicate_of"] == bobs_first["id"]
    assert api.leads(acme)[0]["duplicate_of"] is None
    assert visit(api, key_a).json()["business_name"] == "Acme"
    assert visit(api, key_b).json()["business_name"] == "Bobs"
    # Alice cannot read Bob's form or key by any route.
    assert api.call(alice, "GET", f"/businesses/{bobs}/form").status_code == 404


def test_errors_share_one_shape_and_never_echo_what_was_sent(api: Api) -> None:
    owner = api.user()
    business = api.create(owner)
    key = enable(api, owner, business)
    attempts: list[tuple[str, str, dict[str, Any]]] = [
        ("POST", "/public/forms/" + key + "/leads", {"json": {"name": MARKER}}),  # no contact
        ("POST", "/public/forms/" + key + "/leads", {"json": {"name": "x", "email": MARKER}}),
        ("POST", "/public/forms/" + key + "/leads", {"json": {"name": "x", "phone": MARKER}}),
        ("POST", "/public/forms/" + key + "/leads", {"json": {"name": "x", "role": MARKER}}),
        ("POST", "/public/forms/" + key + "/leads", {"content": MARKER}),  # not JSON
        ("POST", f"/public/forms/{MARKER}/leads", {"json": {"name": MARKER}}),
        ("GET", f"/public/forms/{MARKER}", {}),
        ("POST", "/businesses", {"json": {"name": MARKER * 20}}),
        ("PATCH", path(business), {"json": {"heading": MARKER * 20}}),
        ("POST", "/invites/accept", {"json": {"code": MARKER}}),
        ("POST", f"/businesses/{business}/invites", {"json": {"email": MARKER}}),
    ]
    for method, url, kw in attempts:
        response = api.call(owner, method, url, **kw)
        body = response.json()
        assert 400 <= response.status_code < 500, (method, url, response.status_code)
        assert set(body) == {"error"}
        assert set(body["error"]) >= {"code", "message", "request_id"}
        assert re.fullmatch(r"[0-9a-f-]{8,}", body["error"]["request_id"])
        assert MARKER not in response.text, (method, url)
    assert api.leads(business) == []


def test_no_route_works_without_a_valid_sign_in_except_the_public_ones(api: Api) -> None:
    owner = api.user()
    business = api.create(owner)
    key = enable(api, owner, business)
    base = f"/businesses/{business}"
    private = [
        ("GET", "/me"),
        ("GET", "/businesses"),
        ("POST", "/businesses"),
        ("GET", base),
        ("PATCH", base),
        ("GET", f"{base}/members"),
        ("GET", f"{base}/invites"),
        ("POST", f"{base}/invites"),
        ("GET", f"{base}/form"),
        ("PATCH", f"{base}/form"),
        ("POST", f"{base}/form/rotate-key"),
        ("GET", f"{base}/leads/board"),
        ("PATCH", f"{base}/leads/{uuid4()}/stage"),
        ("GET", f"{base}/leads/{uuid4()}/stage-history"),
        ("POST", "/invites/accept"),
    ]
    bad_credentials: list[dict[str, str]] = [
        {},
        {"Authorization": "Bearer not-a-token"},
        {"Authorization": f"Bearer {token(secret='x' * 64)}"},  # wrong signing key
        {"Authorization": f"Bearer {token(exp=1)}"},  # expired
        {"Authorization": f"Bearer {token(aud='anon')}"},  # public anon-style audience
        {"Authorization": f"Bearer {token(sub='not-a-uuid')}"},
        {"Authorization": f"Basic {owner}"},
    ]
    for method, url in private:
        for headers in bad_credentials:
            response = api.client.request(method, url, headers=headers, json={})
            assert response.status_code == 401, (method, url, headers)
            assert response.json()["error"]["code"] == "unauthorized"
    # The public routes need none, and a bad Authorization header does not break them.
    assert api.client.get(f"/public/forms/{key}").status_code == 200
    ok = api.client.post(
        f"/public/forms/{key}/leads",
        json={"name": "Sam", "email": "s@example.com"},
        headers={"Authorization": "Bearer junk"},
    )
    assert ok.status_code == 201 and len(api.leads(business)) == 1


def test_a_flood_of_leads_is_capped_and_hurts_nobody_else(api: Api) -> None:
    alice, bob = api.user(), api.user()
    acme, bobs = api.create(alice, "Acme"), api.create(bob, "Bobs")
    key_a, key_b = enable(api, alice, acme), enable(api, bob, bobs)

    codes = [
        submit(api, key_a, {"name": f"Bot {i}", "email": f"bot{i}@example.com"}).status_code
        for i in range(14)
    ]
    assert codes == [201] * 10 + [429] * 4
    assert len(api.leads(acme)) == 10
    limited = submit(api, key_a, {"name": "Late", "email": "late@example.com"})
    assert limited.json()["error"]["code"] == "rate_limited" and "Retry-After" in limited.headers
    assert MARKER not in limited.text

    # Signed-in work is not part of the public limit, so the businesses can still run.
    assert api.call(alice, "GET", f"/businesses/{acme}").status_code == 200
    assert api.call(bob, "GET", f"/businesses/{bobs}/form").status_code == 200
    assert api.leads(bobs) == []  # the flood did not reach Bob's business
    assert key_b != key_a


def test_the_openapi_document_lists_every_route_the_journeys_use(api: Api) -> None:
    """If a route is renamed, the journeys above must be updated rather than quietly skipped."""
    paths = api.client.get("/openapi.json").json()["paths"]
    for expected in [
        "/me",
        "/businesses",
        "/businesses/{business_id}",
        "/businesses/{business_id}/members",
        "/businesses/{business_id}/invites",
        "/businesses/{business_id}/form",
        "/businesses/{business_id}/form/rotate-key",
        "/businesses/{business_id}/leads",
        "/businesses/{business_id}/leads/board",
        "/businesses/{business_id}/leads/{lead_id}/stage",
        "/businesses/{business_id}/leads/{lead_id}/stage-history",
        "/invites/accept",
        "/public/forms/{public_key}",
        "/public/forms/{public_key}/leads",
    ]:
        assert expected in paths, expected
